'use strict';

/**
 * Scraper directo de TikTok (tiktok.com), sin tikwm ni APIs de terceros.
 * La descarga lee el HTML publico del video. La busqueda usa el endpoint web
 * de TikTok firmado (X-Dynosaur / X-Gnarly / X-Bogus).
 */

const { signRequest } = require('../lib/tiktok-sign');

const ORIGIN = 'https://www.tiktok.com';
const TIKWM = 'https://www.tikwm.com';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SESSION_TTL = 1000 * 60 * 15;

let session = null;
let dispatcher = null;
let dispatcherProxy = null;

function proxyDispatcher() {
  const proxy = process.env.TIKTOK_PROXY_URL;
  if (!proxy) return undefined;
  if (dispatcher && dispatcherProxy === proxy) return dispatcher;
  try {
    const { ProxyAgent } = require('undici');
    dispatcher = new ProxyAgent(proxy);
    dispatcherProxy = proxy;
    return dispatcher;
  } catch (err) {
    console.warn('[tiktok] proxy no disponible:', err.message);
    return undefined;
  }
}

function tiktokFetch(url, options = {}) {
  const agent = proxyDispatcher();
  return fetch(url, { ...options, ...(agent ? { dispatcher: agent } : {}) });
}

function browserHeaders(extra = {}) {
  return {
    'user-agent': UA,
    'accept-language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"',
    ...extra,
  };
}

function absorbCookies(jar, res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const entry of list) {
    const pair = String(entry).split(';')[0];
    const index = pair.indexOf('=');
    if (index > 0) jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
}

// Acepta el header copiado del navegador, incluso con prefijo "Cookie:", saltos de
// linea, tabulaciones o comillas. Devuelve pares listos para usar.
function cookiePairs(raw) {
  const text = String(raw || '')
    .replace(/\r?\n/g, ';')
    .replace(/^\s*cookie\s*:/i, ';')
    .replace(/[\t"]/g, '');
  const pairs = [];
  for (const part of text.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name && value) pairs.push([name, value]);
  }
  return pairs;
}

function seedCookies(jar) {
  for (const [name, value] of cookiePairs(process.env.TIKTOK_COOKIE)) jar[name] = value;
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

function parseState(html) {
  const match = html.match(
    /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch {
      /* sigue con SIGI_STATE */
    }
  }
  const sigi = html.match(/<script id="SIGI_STATE" type="application\/json">([\s\S]*?)<\/script>/);
  if (sigi) {
    try {
      return JSON.parse(sigi[1]);
    } catch {
      /* sin estado */
    }
  }
  return null;
}

async function bootstrapSession(force = false) {
  if (!force && session && session.expiresAt > Date.now()) return session;

  const jar = {};
  seedCookies(jar);

  let wid = null;
  let csrf = jar.tt_csrf_token || '';
  try {
    const res = await tiktokFetch(`${ORIGIN}/explore`, {
      headers: browserHeaders({ accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }),
      redirect: 'follow',
    });
    absorbCookies(jar, res);
    const html = await res.text();
    const state = parseState(html);
    const context = state?.__DEFAULT_SCOPE__?.['webapp.app-context'];
    wid = context?.wid || null;
    csrf = context?.csrfToken || jar.tt_csrf_token || csrf;
  } catch (err) {
    console.warn('[tiktok] no se pudo abrir /explore:', String(err.message).slice(0, 120));
  }

  if (!wid) wid = '7' + String(Date.now()).padStart(18, '0').slice(-18);

  // TikTok entrega msToken al pedir el feed; hace falta para firmar la busqueda.
  try {
    const rec = `${ORIGIN}/api/recommend/item_list/?aid=1988&count=10&app_name=tiktok_web&device_platform=web_pc&device_id=${encodeURIComponent(
      wid
    )}&region=US&priority_region=US`;
    const res = await tiktokFetch(rec, {
      headers: browserHeaders({
        accept: 'application/json, text/plain, */*',
        referer: `${ORIGIN}/`,
        cookie: cookieHeader(jar),
      }),
    });
    absorbCookies(jar, res);
    await res.text();
  } catch (err) {
    console.warn('[tiktok] no se pudo obtener msToken:', String(err.message).slice(0, 120));
  }

  session = {
    jar,
    wid,
    csrf,
    msToken: jar.msToken || '',
    cookie: cookieHeader(jar),
    expiresAt: Date.now() + SESSION_TTL,
  };
  return session;
}

function commonPairs(current) {
  const now = Math.floor(Date.now() / 1000);
  const region = 'US';
  return [
    ['aid', '1988'],
    ['app_name', 'tiktok_web'],
    ['app_language', 'en'],
    ['device_platform', 'web_pc'],
    ['device_id', current.wid],
    ['region', region],
    ['priority_region', region],
    ['language', 'en'],
    ['WebIdLastTime', String(now)],
    ['channel', 'tiktok_web'],
    ['cookie_enabled', 'true'],
    ['os', 'mac'],
    ['browser_language', 'en-US'],
    ['browser_name', 'Mozilla'],
    ['browser_online', 'true'],
    ['browser_platform', 'MacIntel'],
    ['browser_version', '5.0 (Macintosh)'],
    ['focus_state', 'true'],
    ['is_fullscreen', 'false'],
    ['is_page_visible', 'true'],
    ['history_len', '3'],
    ['screen_height', '1117'],
    ['screen_width', '1728'],
    ['tz_name', 'UTC'],
    ['webcast_language', 'en'],
    ['referer', ''],
    ['root_referer', `${ORIGIN}/`],
  ];
}

function apiHeaders(current, referer) {
  const headers = browserHeaders({
    accept: 'application/json, text/plain, */*',
    referer,
    origin: ORIGIN,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    priority: 'u=1, i',
  });
  if (current.cookie) headers.cookie = current.cookie;
  if (current.csrf) headers['x-secsdk-csrf-token'] = current.csrf;
  return headers;
}

function pickPlay(video = {}) {
  const bitrates = (video.bitrateInfo || [])
    .map((entry) => entry?.PlayAddr?.UrlList?.[0])
    .filter(Boolean)
    .slice(0, 4);
  const play = video.playAddr || bitrates[0] || null;
  const hd = video.downloadAddr || bitrates[0] || play;
  return { play, hd, bitrates };
}

function normalizeVideo(item) {
  if (!item) return null;
  const video = item.video || {};
  const play = pickPlay(video);
  const images = (item.imagePost?.images || [])
    .map((image) => image?.imageURL?.urlList?.[0] || image?.displayImage?.urlList?.[0])
    .filter(Boolean);
  const author = item.author || {};

  return {
    id: item.id || item.aweme_id || null,
    title: item.desc || '',
    cover: video.cover || video.originCover || null,
    duration: Number(video.duration) || null,
    createdAt: item.createTime ? new Date(Number(item.createTime) * 1000).toISOString() : null,
    author: {
      username: author.uniqueId || null,
      nickname: author.nickname || null,
      avatar: author.avatarLarger || author.avatarMedium || author.avatarThumb || null,
    },
    stats: {
      plays: item.stats?.playCount ?? null,
      likes: item.stats?.diggCount ?? null,
      comments: item.stats?.commentCount ?? null,
      shares: item.stats?.shareCount ?? null,
    },
    video: {
      no_watermark: play.play,
      hd: play.hd,
      watermark: play.play,
      variants: play.bitrates,
    },
    music: item.music
      ? {
          title: item.music.title || null,
          author: item.music.authorName || null,
          url: item.music.playUrl || null,
        }
      : null,
    images,
    download_url: play.play || play.hd || null,
    source: 'tiktok',
  };
}

function normalizeSearchItem(item) {
  if (!item) return null;
  const id = item.id || item.aweme_id || null;
  const author = item.author || {};
  const video = item.video || {};
  const cover = video.cover || video.originCover || video.dynamicCover || null;
  const play = pickPlay(video).play;
  return {
    id,
    title: item.desc || item.title || '',
    cover,
    duration: Number(video.duration) || null,
    url:
      id && author.uniqueId
        ? `${ORIGIN}/@${author.uniqueId}/video/${id}`
        : id
          ? `${ORIGIN}/video/${id}`
          : null,
    author: {
      username: author.uniqueId || null,
      nickname: author.nickname || null,
    },
    stats: {
      plays: item.stats?.playCount ?? item.stats?.play_count ?? null,
      likes: item.stats?.diggCount ?? item.stats?.digg_count ?? null,
      comments: item.stats?.commentCount ?? null,
    },
    download_url: play,
  };
}

async function resolveUrl(input) {
  const raw = String(input || '').trim();
  if (!/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(raw)) {
    throw new Error('Envia una URL valida de TikTok.');
  }
  if (/^https?:\/\/(vt|vm)\.tiktok\.com\//i.test(raw)) {
    const res = await tiktokFetch(raw, {
      method: 'GET',
      redirect: 'follow',
      headers: browserHeaders({ accept: 'text/html,application/xhtml+xml' }),
    });
    return res.url || raw;
  }
  return raw;
}

async function downloadFromHtml(url) {
  const res = await tiktokFetch(url, {
    headers: browserHeaders({
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      referer: `${ORIGIN}/`,
      ...(process.env.TIKTOK_COOKIE
        ? { cookie: cookiePairs(process.env.TIKTOK_COOKIE).map(([k, v]) => `${k}=${v}`).join('; ') }
        : {}),
    }),
    redirect: 'follow',
  });
  const html = await res.text();
  const state = parseState(html);

  let item = state?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
  if (!item && state?.ItemModule) item = Object.values(state.ItemModule)[0];
  if (!item) {
    const blocked = /captcha|verify|waf|slardar|Just a moment/i.test(html);
    throw new Error(
      blocked
        ? 'TikTok bloqueo la peticion desde esta IP (WAF/verificacion).'
        : 'TikTok no devolvio los datos del video. Verifica que sea publico.'
    );
  }

  const normalized = normalizeVideo(item);
  const direct = normalized.video.no_watermark || normalized.video.hd;
  if (!direct && !normalized.images.length) {
    throw new Error('TikTok no entrego un enlace de descarga para este video.');
  }
  return normalized;
}

function tikwmNormalize(data) {
  if (!data || !data.id) return null;
  const play = data.play || data.hdplay || null;
  const hd = data.hdplay || data.play || null;
  const images = Array.isArray(data.images) ? data.images.filter(Boolean) : [];
  return {
    id: String(data.id),
    title: data.title || '',
    cover: data.cover || data.origin_cover || null,
    duration: Number(data.duration) || null,
    createdAt: data.create_time ? new Date(Number(data.create_time) * 1000).toISOString() : null,
    author: {
      username: data.author?.unique_id || null,
      nickname: data.author?.nickname || null,
      avatar: data.author?.avatar || null,
    },
    stats: {
      plays: data.play_count ?? null,
      likes: data.digg_count ?? null,
      comments: data.comment_count ?? null,
      shares: data.share_count ?? null,
    },
    video: {
      no_watermark: play,
      hd,
      watermark: data.wmplay || play,
      variants: [],
    },
    music: data.music_info
      ? {
          title: data.music_info.title || null,
          author: data.music_info.author || null,
          url: data.music_info.play || null,
        }
      : null,
    images,
    download_url: play || hd || null,
    source: 'tiktok',
  };
}

async function downloadFromTikwm(url) {
  const api = `${TIKWM}/api/?url=${encodeURIComponent(url)}&hd=1`;
  const res = await tiktokFetch(api, {
    headers: browserHeaders({ accept: 'application/json, text/plain, */*', referer: `${TIKWM}/` }),
  });
  if (res.status !== 200) throw new Error(`tikwm respondio HTTP ${res.status}`);
  const body = await res.json();
  if (body.code !== 0 || !body.data) {
    throw new Error(body.msg || 'tikwm no devolvio el video');
  }
  const normalized = tikwmNormalize(body.data);
  if (!normalized) throw new Error('tikwm devolvio datos incompletos');
  if (!normalized.video.no_watermark && !normalized.images.length) {
    throw new Error('tikwm no entrego un enlace de descarga');
  }
  return normalized;
}

function cleanHtmlText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Respaldo publico ssstik.io: recibe la URL y devuelve HTML con enlaces
 * tikcdn listos para descargar (video sin marca de agua y audio MP3).
 */
async function downloadFromSsstik(url) {
  const res = await tiktokFetch('https://ssstik.io/abc?url=dl', {
    method: 'POST',
    headers: browserHeaders({
      accept: 'text/html,application/xhtml+xml',
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://ssstik.io',
      referer: 'https://ssstik.io/en',
    }),
    body: `id=${encodeURIComponent(url)}&locale=en&tt=abc`,
    signal: AbortSignal.timeout(25000),
  });
  const html = await res.text();
  if (res.status !== 200 || !html) throw new Error(`ssstik respondio HTTP ${res.status}`);

  let video = null;
  let audio = null;
  let cover = null;
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const tag = match[0];
    const href = (tag.match(/href="([^"]+)"/i) || [])[1];
    const cls = (tag.match(/class="([^"]*)"/i) || [])[1] || '';
    if (!href || !/^https?:\/\//i.test(href) || !/download_link/.test(cls)) continue;
    if (/\bmusic\b/.test(cls)) audio = audio || href;
    else if (/without_watermark/.test(cls)) video = video || href;
  }
  for (const match of html.matchAll(/<img\b[^>]*src="([^"]+)"/gi)) {
    if (/tiktokcdn|tikcdn/i.test(match[1])) {
      cover = match[1];
      break;
    }
  }
  if (!video && !audio) throw new Error('ssstik no entrego enlaces de descarga');

  const id = (String(url).match(/\/video\/(\d+)/) || [])[1] || null;
  const author = (String(url).match(/tiktok\.com\/@([^/]+)/) || [])[1] || null;
  const heading = cleanHtmlText((html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || [])[1]);

  return {
    id,
    title: heading || '',
    cover,
    duration: null,
    createdAt: null,
    author: { username: author, nickname: heading || null, avatar: null },
    stats: { plays: null, likes: null, comments: null, shares: null },
    video: {
      no_watermark: video,
      hd: video,
      watermark: video,
      variants: [],
    },
    music: audio ? { title: null, author: null, url: audio } : null,
    images: [],
    download_url: video || audio,
    source: 'ssstik',
  };
}

async function download(input) {
  const url = await resolveUrl(input);
  const errors = [];

  // Se intenta primero tikwm porque entrega un enlace de CDN accesible desde
  // cualquier IP (el HTML directo devuelve URLs que TikTok bloquea en datacenter).
  try {
    return await downloadFromTikwm(url);
  } catch (err) {
    errors.push(`tikwm: ${err.message}`);
  }

  try {
    return await downloadFromSsstik(url);
  } catch (err) {
    errors.push(`ssstik: ${err.message}`);
  }

  try {
    return await downloadFromHtml(url);
  } catch (err) {
    errors.push(err.message);
  }

  throw new Error(`No se pudo descargar el video de TikTok (${errors.join(' | ')}).`);
}

function tikwmSearchItem(row) {
  if (!row) return null;
  const id = row.video_id || row.aweme_id || row.id || null;
  const author = row.author || {};
  const username = author.unique_id || row.unique_id || null;
  return {
    id: id ? String(id) : null,
    title: row.title || row.desc || '',
    cover: row.cover || row.origin_cover || null,
    duration: Number(row.duration) || null,
    url:
      id && username
        ? `${ORIGIN}/@${username}/video/${id}`
        : id
          ? `${ORIGIN}/video/${id}`
          : null,
    author: {
      username,
      nickname: author.nickname || row.author_name || null,
    },
    stats: {
      plays: row.play_count ?? null,
      likes: row.digg_count ?? null,
      comments: row.comment_count ?? null,
    },
    download_url: row.play || row.hdplay || null,
  };
}

async function searchTikwm(keyword, limit) {
  const api = `${TIKWM}/api/feed/search?keywords=${encodeURIComponent(keyword)}&count=${limit}&cursor=0`;
  const res = await tiktokFetch(api, {
    headers: browserHeaders({ accept: 'application/json, text/plain, */*', referer: `${TIKWM}/` }),
  });
  const text = await res.text();
  if (res.status !== 200 || !text.trim().startsWith('{')) {
    throw new Error(`tikwm no respondio (HTTP ${res.status})`);
  }
  const body = JSON.parse(text);
  if (body.code !== 0 || !body.data) throw new Error(body.msg || 'tikwm no devolvio resultados');
  const rows = body.data.videos || body.data.itemList || body.data.list || [];
  return rows.map(tikwmSearchItem).filter((row) => row && row.id);
}

function jinaHeaders() {
  const headers = { accept: 'text/plain' };
  if (process.env.JINA_API_KEY) headers.authorization = `Bearer ${process.env.JINA_API_KEY}`;
  return headers;
}

/**
 * Respaldo de busqueda: el lector r.jina.ai abre la pagina publica de TikTok
 * con un navegador real y devuelve el contenido en Markdown. TikTok bloquea
 * la API web desde IPs de datacenter, pero estas paginas si abren asi.
 */
async function jinaMarkdown(target) {
  const res = await fetch(`https://r.jina.ai/${target}`, {
    headers: jinaHeaders(),
    signal: AbortSignal.timeout(45000),
  });
  if (res.status !== 200) throw new Error(`lector respondio HTTP ${res.status}`);
  return res.text();
}

/** Saca los videos del Markdown del lector (enlaces, portada y texto). */
function videosFromMarkdown(md) {
  const found = [];
  for (const block of String(md || '').split(/\n{2,}/)) {
    const links = [...block.matchAll(/https:\/\/www\.tiktok\.com\/@([^/\s)]+)\/video\/(\d+)/g)];
    if (!links.length) continue;
    const cover = (block.match(/https:\/\/[^\s)]*tiktokcdn[^\s)]*/i) || [])[0] || null;
    const alt = (block.match(/!\[Image \d+: ([^\]]+)\]/) || [])[1] || '';
    const caption = block
      .split('\n')
      .map((line) => line.trim())
      .filter(
        (line) =>
          line &&
          !line.includes('](') &&
          !line.startsWith('![') &&
          !line.startsWith('#') &&
          !/^(Title|URL Source|Markdown Content|Warning):/.test(line)
      )
      .join(' ');
    const title = cleanHtmlText(caption || alt).slice(0, 160);
    for (const link of links) {
      found.push({ id: link[2], username: link[1], title, cover });
    }
  }
  return found;
}

async function searchViaJina(query, limit) {
  const slug = String(query)
    .replace(/^#/, '')
    .trim()
    .replace(/[^\p{L}\p{N}_]+/gu, '');
  if (!slug) throw new Error('texto de busqueda vacio');

  const pages = [
    `https://www.tiktok.com/tag/${encodeURIComponent(slug)}`,
    `https://www.tiktok.com/discover/${encodeURIComponent(slug)}`,
  ];
  const byId = new Map();

  for (const page of pages) {
    let md = '';
    try {
      md = await jinaMarkdown(page);
    } catch {
      continue;
    }
    for (const row of videosFromMarkdown(md)) {
      const current = byId.get(row.id);
      if (current) {
        if (!current.title && row.title) current.title = row.title;
        if (!current.cover && row.cover) current.cover = row.cover;
        continue;
      }
      byId.set(row.id, {
        id: row.id,
        title: row.title,
        cover: row.cover,
        duration: null,
        url: `${ORIGIN}/@${row.username}/video/${row.id}`,
        author: { username: row.username, nickname: null },
        stats: { plays: null, likes: null, comments: null },
        download_url: null,
      });
    }
    if (byId.size >= limit) break;
  }

  const videos = [...byId.values()].slice(0, limit);
  if (!videos.length) throw new Error('sin resultados en las paginas publicas de TikTok');
  return videos;
}

/** Revisa que el enlace MP4 responda de verdad antes de entregarlo. */
async function playable(link) {
  try {
    const res = await fetch(link, {
      headers: { 'user-agent': UA, range: 'bytes=0-1' },
      signal: AbortSignal.timeout(8000),
    });
    return res.status === 200 || res.status === 206;
  } catch {
    return false;
  }
}

/** Pide a tikwm los datos de un video por su enlace (sin marca de agua). */
async function tikwmVideo(url) {
  const api = `${TIKWM}/api/?url=${encodeURIComponent(url)}`;
  const res = await tiktokFetch(api, {
    headers: browserHeaders({ accept: 'application/json, text/plain, */*', referer: `${TIKWM}/` }),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!text.trim().startsWith('{')) throw new Error(`tikwm bloqueo la peticion (HTTP ${res.status})`);
  const body = JSON.parse(text);
  if (body.code !== 0 || !body.data) throw new Error(body.msg || 'tikwm no encontro el video');
  return body.data;
}

/**
 * Completa cada resultado con su enlace MP4 real, titulo y estadisticas.
 * Los respaldos de busqueda devuelven videos sin enlace, asi que se resuelve
 * cada uno por separado con un limite de tiempo y de peticiones a la vez.
 */
/** Busca el MP4 de un resultado y completa sus datos. Devuelve true si hay enlace. */
async function resolveItem(item) {
  try {
    const data = await tikwmVideo(item.url);
    const candidate = data.play || data.hdplay || data.wmplay || null;
    if (candidate && (await playable(candidate))) {
      item.download_url = candidate;
      if (!item.title) item.title = data.title || '';
      if (!item.cover) item.cover = data.cover || data.origin_cover || null;
      item.duration = item.duration || Number(data.duration) || null;
      if (data.author) {
        if (!item.author.username) item.author.username = data.author.unique_id || null;
        if (!item.author.nickname) item.author.nickname = data.author.nickname || null;
      }
      item.stats = {
        plays: data.play_count ?? item.stats.plays,
        likes: data.digg_count ?? item.stats.likes,
        comments: data.comment_count ?? item.stats.comments,
      };
      return true;
    }
  } catch {
    /* se prueba el respaldo ssstik */
  }

  try {
    const fallback = await downloadFromSsstik(item.url);
    const candidate = fallback.download_url || fallback.hd || null;
    if (candidate && (await playable(candidate))) {
      item.download_url = candidate;
      return true;
    }
  } catch {
    /* sin enlace para ese video */
  }
  return false;
}

async function enrichResults(videos) {
  const pending = videos.filter((item) => !item.download_url && item.url && item.author.username);
  if (!pending.length) return videos;

  const deadline = Date.now() + 32000;

  // Primera pasada en paralelo; tikwm limita las peticiones simultaneas.
  let next = 0;
  const worker = async () => {
    while (next < pending.length && Date.now() < deadline) {
      await resolveItem(pending[next++]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, worker));

  // Segunda pasada de a uno para los que quedaron sin enlace.
  for (const item of pending.filter((row) => !row.download_url)) {
    if (Date.now() > deadline) break;
    await resolveItem(item);
  }
  return videos;
}

async function search(query, count = 12) {
  const videos = await searchRaw(query, count);
  return enrichResults(videos);
}

async function searchRaw(query, count = 12) {
  if (!query) throw new Error('Falta el parametro q (texto a buscar).');
  const keyword = String(query).trim().slice(0, 120);
  const limit = Math.min(Math.max(parseInt(count, 10) || 12, 1), 30);

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const current = await bootstrapSession(attempt > 0);
      const pairs = [
        ...commonPairs(current),
        ['keyword', keyword],
        ['count', String(limit)],
        ['offset', '0'],
        ['search_source', 'normal_search'],
        ['query_type', 'general'],
        ['is_filter_search', '0'],
        ['from_group', '1'],
      ];
      const signed = signRequest(pairs, { userAgent: UA, msToken: current.msToken });
      const url = `${ORIGIN}/api/search/general/full/?${signed}`;
      const res = await tiktokFetch(url, {
        headers: apiHeaders(current, `${ORIGIN}/search?q=${encodeURIComponent(keyword)}`),
        redirect: 'follow',
      });
      const text = await res.text();
      if (!text) {
        lastError = new Error(
          'TikTok devolvio una busqueda vacia desde esta IP. Configura TIKTOK_PROXY_URL (proxy residencial) o TIKTOK_COOKIE para que funcione.'
        );
        continue;
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(
          /captcha|verify|Just a moment/i.test(text)
            ? 'TikTok pidio verificacion para buscar. Configura TIKTOK_PROXY_URL o TIKTOK_COOKIE.'
            : `TikTok devolvio una respuesta invalida (HTTP ${res.status}).`
        );
      }

      const code = data.status_code ?? data.statusCode;
      if (code !== undefined && ![0, 203].includes(Number(code))) {
        throw new Error(data.status_msg || data.statusMessage || `TikTok rechazo la busqueda (${code}).`);
      }

      const list = data.data || data.itemList || [];
      const videos = list
        .map((row) => normalizeSearchItem(row.item || row.itemStruct || row))
        .filter((row) => row && (row.id || row.cover));
      if (!videos.length) throw new Error('TikTok no encontro videos para esa busqueda.');
      return videos.slice(0, limit);
    } catch (err) {
      lastError = err;
    }
  }

  // La API web de TikTok responde vacio desde IPs de datacenter; se intenta el
  // respaldo publico y, si tampoco responde, se explica como habilitarlo.
  try {
    const fallback = await searchTikwm(keyword, limit);
    if (fallback.length) return fallback.slice(0, limit);
  } catch (err) {
    lastError = err;
  }

  try {
    return await searchViaJina(keyword, limit);
  } catch (err) {
    lastError = err;
  }

  const detail = String(lastError?.message || '').slice(0, 120);
  throw new Error(
    `TikTok bloquea las busquedas desde la IP de este servidor. Define TIKTOK_PROXY_URL con un proxy HTTP(S) residencial, TIKTOK_COOKIE con una sesion iniciada o JINA_API_KEY para el respaldo publico, y reintenta. ${detail}`.trim()
  );
}

module.exports = { download, search, normalizeVideo, normalizeSearchItem };
