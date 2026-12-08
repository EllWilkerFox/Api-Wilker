'use strict';

// Scraper de y2mate.gs, sacado de su propio JS (/js/<hash>/y2mate.js).
// Flujo real del sitio:
//   1. La API key viene ofuscada en el HTML: decrypt(base64, llave) con XOR.
//   2. GET https://eta.<endpoint>/api/v1/auth?api_key=<key>  -> { geo, key }
//   3. GET https://eta.<endpoint>/api/v1/init (Bearer <key>) -> { convertURL }
//   4. GET <convertURL>&v=<id>&f=mp3|mp4 -> { redirectURL?, progressURL, downloadURL, progress }
//   5. GET <progressURL> hasta progress >= 3
//   6. downloadURL + &v=<id>&f=<formato>&r=<host>
// Si la ruta "eta" falla, usa el respaldo interno (workers.dev) igual que el sitio.

const axios = require('axios');

const SITE = 'https://y2mate.gs';
const LANG_PATH = '/es/';
const DEFAULT_ENDPOINT = 'etacloud.org';
const INTERNAL_API =
  'https://fancy-sea-5d3d.holy-breeze-fec5.workers.dev/?m=i';
const SESSION_TTL = 5 * 60 * 1000;
const POLL_INTERVAL = 3000;
const MAX_POLLS = 40;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const http = axios.create({
  timeout: 20000,
  maxRedirects: 5,
  validateStatus: () => true,
  headers: {
    'user-agent': UA,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'es-ES,es;q=0.9,en;q=0.8',
    origin: SITE,
    referer: `${SITE}/es/`,
  },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function xorDecode(encoded, key) {
  const raw = Buffer.from(String(encoded), 'base64').toString('binary');
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    out += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return out;
}

function extractId(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/|\/v\/)([a-zA-Z0-9_-]{11})/.exec(s);
  return m ? m[1] : null;
}

function sanitize(name, fallback) {
  return (
    String(name || fallback || 'video')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || fallback || 'video'
  );
}

function bodyText(res) {
  if (typeof res.data === 'string') return res.data;
  try {
    return JSON.stringify(res.data);
  } catch {
    return '';
  }
}

/** Lee del HTML la API key ofuscada y del JS el host de la API. */
async function getCredentials() {
  const page = await http.get(SITE + LANG_PATH);
  if (page.status !== 200) throw new Error(`y2mate: HTTP ${page.status} en la home`);
  const html = bodyText(page);

  const keyMatch = /decrypt\('([^']+)','([^']+)'\)/.exec(html);
  if (!keyMatch) throw new Error('y2mate: no se pudo leer la API key');
  const apiKey = xorDecode(keyMatch[1], keyMatch[2]);

  let endpoint = DEFAULT_ENDPOINT;
  const jsPath = (/src="(\/js\/[^"]+\.js)"/.exec(html) || [])[1];
  if (jsPath) {
    try {
      const js = await http.get(SITE + jsPath);
      const m = /endpoint=atob\("([^"]+)"\)/.exec(bodyText(js));
      if (m) endpoint = Buffer.from(m[1], 'base64').toString('utf8');
    } catch {
      // nos quedamos con el host por defecto
    }
  }
  return { apiKey, endpoint };
}

let session = null;

async function getSession() {
  if (session && Date.now() - session.at < SESSION_TTL) return session;

  const { apiKey, endpoint } = await getCredentials();

  const auth = await http.get(
    `https://eta.${endpoint}/api/v1/auth?api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`
  );
  if (auth.status !== 200 || !auth.data || !auth.data.key) {
    throw new Error(`y2mate: auth rechazado (HTTP ${auth.status})`);
  }

  const init = await http.get(`https://eta.${endpoint}/api/v1/init?_=${Date.now()}`, {
    headers: { authorization: `Bearer ${auth.data.key}` },
  });
  if (init.status !== 200 || !init.data || !init.data.convertURL) {
    throw new Error(`y2mate: init rechazado (HTTP ${init.status})`);
  }

  session = {
    at: Date.now(),
    apiKey,
    endpoint,
    convertURL: init.data.convertURL,
    geo: Boolean(auth.data.geo),
  };
  return session;
}

function finalize(data, videoId, format, source) {
  const base = String(data.downloadURL || '');
  if (!base) throw new Error('y2mate: sin URL de descarga');
  const clean = base.split('&v=')[0];
  const sep = clean.includes('?') ? '&' : '?';
  const downloadUrl = `${clean}${sep}v=${videoId}&f=${format}&r=y2mate.gs`;

  return {
    videoId,
    title: data.title || `Video ${videoId}`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: data.duration ?? null,
    uploader: null,
    format,
    bitrate: format === 'mp3' ? '192 kbps' : null,
    quality: format === 'mp3' ? null : '720p',
    source,
    downloadUrl,
    fileName: `${sanitize(data.title, videoId)}.${format}`,
  };
}

/** Sigue progressURL hasta que el sitio marca progress >= 3. */
async function followProgress(data, videoId, format, getUrl) {
  let current = data;
  let polls = 0;
  while (current.progressURL && Number(current.progress) < 3 && polls < MAX_POLLS) {
    await sleep(POLL_INTERVAL);
    const res = await getUrl(current.progressURL);
    if (!res || res.error) throw new Error(`y2mate: error ${res && res.error} al convertir`);
    current = res;
    polls++;
  }
  if (!current.downloadURL) throw new Error('y2mate: la conversion no termino');
  return finalize(current, videoId, format, 'y2mate');
}

/** Ruta principal: eta.etacloud.org (auth + init + convert). */
async function viaEta(videoId, format) {
  const s = await getSession();

  const getUrl = async (url) => {
    const res = await http.get(`${url}&_=${Date.now()}`);
    if (res.status !== 200) throw new Error(`y2mate: HTTP ${res.status}`);
    return res.data;
  };

  let data = await getUrl(`${s.convertURL}&v=${videoId}&f=${format}`);
  if (!data) throw new Error('y2mate: respuesta vacia');
  if (data.error) throw new Error(`y2mate: error ${data.error}`);

  if (Number(data.redirect) === 1 && data.redirectURL) {
    data = await getUrl(`${data.redirectURL}&v=${videoId}&f=${format}`);
    if (!data || data.error) throw new Error(`y2mate: error ${data && data.error}`);
  }

  if (data.downloadURL && !data.progressURL) return finalize(data, videoId, format, 'y2mate');
  return followProgress(data, videoId, format, getUrl);
}

/** Respaldo del propio sitio cuando la ruta eta falla. */
async function viaInternal(videoId, format) {
  const { apiKey } = await getCredentials();
  const getUrl = async (url) => {
    const res = await http.get(url);
    if (res.status !== 200) throw new Error(`y2mate-internal: HTTP ${res.status}`);
    return res.data;
  };

  let data = await getUrl(
    `${INTERNAL_API}&k=${encodeURIComponent(apiKey)}&v=${videoId}&f=${format}&_=${Date.now()}`
  );
  if (!data) throw new Error('y2mate-internal: respuesta vacia');
  if (data.error) throw new Error(`y2mate-internal: error ${data.error}`);

  if (data.status === 'download' && data.downloadURL) {
    return finalize(data, videoId, format, 'y2mate');
  }
  if (data.status === 'progress') return followProgress(data, videoId, format, getUrl);
  throw new Error('y2mate-internal: estado desconocido');
}

/**
 * Descarga via y2mate.gs.
 * @param {string} input URL o id de YouTube
 * @param {'mp3'|'mp4'} format
 */
async function download(input, format = 'mp3') {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');
  const fmt = format === 'mp3' ? 'mp3' : 'mp4';

  const errors = [];
  try {
    return await viaEta(id, fmt);
  } catch (e) {
    errors.push(e.message);
    session = null;
  }
  try {
    return await viaInternal(id, fmt);
  } catch (e) {
    errors.push(e.message);
  }
  throw new Error(`y2mate fallo: ${errors.join(' | ')}`);
}

const ytaudio = (input) => download(input, 'mp3');
const ytvideo = (input) => download(input, 'mp4');

module.exports = { download, ytaudio, ytvideo, extractId, xorDecode };
