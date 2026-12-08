'use strict';

// Adaptado de la API de SaveTube (yt.savetube.me) para el proyecto.
// Descarga directa via CDN de SaveTube: el servidor de ellos hace el trabajo
// con YouTube, por lo que funciona desde IPs de datacenter (Render).

const crypto = require('crypto');

const BASE_KEY = 'C5D58EF67A7584E4A29F6C35BBC4EB12';
const GET_CDN_URL = 'https://media.savetube.vip/api/random-cdn';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const HEADERS = {
  'content-type': 'application/json',
  origin: 'ytsave.savetube.me',
  referer: 'https://ytsave.savetube.me/',
  'user-agent': UA,
};

const YT_URL_RE =
  /^((?:https?:)?\/\/)?((?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/(?:watch\?v=)?(?:embed\/)?(?:v\/)?(?:shorts\/)?([a-zA-Z0-9_-]{11})/;

function extractId(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(YT_URL_RE);
  return m ? m[3] : null;
}

function decrypt(enc) {
  const src = Buffer.from(enc, 'base64');
  const key = Buffer.from(BASE_KEY, 'hex');
  const iv = src.slice(0, 16);
  const data = src.slice(16);
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  const out = Buffer.concat([decipher.update(data), decipher.final()]).toString();
  return JSON.parse(out);
}

async function postJson(url, body, timeout = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`respuesta no JSON (HTTP ${res.status})`);
    }
    if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

const FALLBACK_CDNS = [
  'cdn403.savetube.vip',
  'cdn400.savetube.vip',
  'cdn401.savetube.vip',
  'cdn405.savetube.vip',
  'cdn406.savetube.vip',
];

async function getCdnList(timeout = 15000, attempts = 4) {
  const list = [];
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(GET_CDN_URL, { headers: HEADERS, signal: ctrl.signal });
      const json = await res.json();
      if (res.ok && json?.cdn && !list.includes(json.cdn)) list.push(json.cdn);
    } catch {
      // siguiente intento
    } finally {
      clearTimeout(timer);
    }
  }
  for (const c of FALLBACK_CDNS) if (!list.includes(c)) list.push(c);
  return list;
}

const VIDEO_QUALITIES = ['144', '240', '360', '480', '720', '1080', '1440', '2160'];
const AUDIO_QUALITIES = ['128'];

/** Errores en los que reintentar con otro CDN no sirve. */
function isPermanent(message) {
  return /processing this video|not available|private video|video unavailable|removed|does not exist|invalid url/i.test(
    String(message || '')
  );
}

/** Devuelve los formatos disponibles del video (info autorizada de SaveTube). */
async function getInfo(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  const cdns = await getCdnList();
  let lastError = null;
  for (const cdn of cdns) {
    try {
      const infoRes = await postJson(`https://${cdn}/v2/info`, {
        url: `https://www.youtube.com/watch?v=${id}`,
      });
      if (!infoRes?.data) throw new Error(infoRes?.message || 'sin info');
      const dec = decrypt(infoRes.data);

      const heights = [...new Set((dec.video_formats || []).map((v) => Number(v.height)).filter(Boolean))]
        .sort((a, b) => a - b);
      const video = (heights.length ? heights : VIDEO_QUALITIES.map(Number)).map((h) => ({
        quality: `${h}p`,
        height: h,
        ext: 'mp4',
        label: `MP4 ${h}p`,
      }));
      const audio = AUDIO_QUALITIES.map((q) => ({
        quality: q,
        ext: 'mp3',
        bitrate: `${q} kbps`,
        label: `MP3 ${q} kbps`,
      }));

      return {
        videoId: id,
        title: dec.title || `Video ${id}`,
        thumbnail: dec.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        duration: dec.duration ?? null,
        durationLabel: dec.durationLabel || null,
        uploader: dec.channel || dec.uploader || null,
        audio,
        video,
      };
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`SaveTube info fallo: ${lastError?.message || 'desconocido'}`);
}

/**
 * Descarga via SaveTube.
 * @param {string} input URL o id de YouTube
 * @param {'mp3'|'mp4'} format
 * @param {string} [quality] altura del video (144..2160) o bitrate de audio (128)
 */
async function download(input, format = 'mp3', quality) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  const isAudio = format === 'mp3';
  const q = isAudio
    ? AUDIO_QUALITIES.includes(String(quality)) ? String(quality) : '128'
    : VIDEO_QUALITIES.includes(String(quality)) ? String(quality) : '720';

  const cdns = await getCdnList();
  let lastError = null;
  for (const cdn of cdns) {
    try {
      const infoRes = await postJson(`https://${cdn}/v2/info`, {
        url: `https://www.youtube.com/watch?v=${id}`,
      });
      if (!infoRes?.data) throw new Error(infoRes?.message || 'sin info');

      const dec = decrypt(infoRes.data);
      if (!dec?.key) throw new Error('sin key de descarga');

      // Ajusta la calidad pedida a las alturas que el video tiene de verdad.
      let actual = q;
      if (!isAudio) {
        const heights = [...new Set((dec.video_formats || []).map((v) => Number(v.height)).filter(Boolean))].sort(
          (a, b) => a - b
        );
        if (heights.length && !heights.includes(Number(q))) {
          const lower = heights.filter((h) => h <= Number(q));
          actual = String(lower.length ? lower[lower.length - 1] : heights[0]);
        }
      }

      const dlRes = await postJson(`https://${cdn}/download`, {
        id: dec.id || id,
        downloadType: isAudio ? 'audio' : 'video',
        quality: actual,
        key: dec.key,
      });

      const downloadUrl = dlRes?.data?.downloadUrl || dlRes?.data?.download_url;
      if (!downloadUrl) throw new Error('sin URL de descarga');

      return {
        videoId: id,
        title: dec.title || `Video ${id}`,
        thumbnail: dec.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        duration: dec.duration ?? null,
        uploader: dec.channel || dec.uploader || null,
        format,
        bitrate: isAudio ? `${q} kbps` : null,
        quality: isAudio ? null : `${actual}p`,
        source: 'savetube',
        downloadUrl,
        fileName: `${(dec.title || id).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120)}.${format}`,
      };
    } catch (e) {
      lastError = e;
      if (isPermanent(e.message)) break;
    }
  }
  throw new Error(`SaveTube fallo en todos los CDN: ${lastError?.message || 'desconocido'}`);
}

const ytmp3 = (input) => download(input, 'mp3');

module.exports = {
  download,
  ytmp3,
  getInfo,
  extractId,
  decrypt,
  VIDEO_QUALITIES,
  AUDIO_QUALITIES,
};
