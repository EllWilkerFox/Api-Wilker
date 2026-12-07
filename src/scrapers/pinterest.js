'use strict';

const { DEFAULT_UA } = require('../lib/http');

const BASE = 'https://www.pinterest.com';
const SESSION_TTL = 1000 * 60 * 20;

let session = { cookie: '', csrf: '', expires: 0 };

function browserHeaders(extra = {}) {
  return {
    'user-agent': DEFAULT_UA,
    accept: 'application/json, text/javascript, */*, q=0.01',
    'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
    'x-pinterest-appstate': 'active',
    'x-requested-with': 'XMLHttpRequest',
    'x-pinterest-pws-handler': 'www/[username].js',
    origin: BASE,
    referer: BASE + '/',
    ...extra,
  };
}

async function getSession() {
  if (session.csrf && Date.now() < session.expires) return session;

  const res = await fetch(BASE + '/', {
    headers: { 'user-agent': DEFAULT_UA, accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
  });
  const rawCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const jar = {};
  for (const cookie of rawCookies) {
    const pair = cookie.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx)] = pair.slice(idx + 1);
  }
  session = {
    cookie: Object.entries(jar)
      .map(([k, v]) => `${k}=${v}`)
      .join('; '),
    csrf: jar.csrftoken || '',
    expires: Date.now() + SESSION_TTL,
  };
  return session;
}

async function resource(name, options, sourceUrl) {
  const s = await getSession();
  const payload = JSON.stringify({ options, context: {} });
  const url =
    `${BASE}/resource/${name}/get/?source_url=${encodeURIComponent(sourceUrl)}` +
    `&data=${encodeURIComponent(payload)}`;

  const headers = browserHeaders(s.csrf ? { 'x-csrftoken': s.csrf } : {});
  if (s.cookie) headers.cookie = s.cookie;
  const res = await fetch(url, { headers, redirect: 'follow' });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      /Invalid Resource Request|rate|just a moment/i.test(text)
        ? 'Pinterest rechazo la solicitud (anti-bot). Reintenta en unos segundos.'
        : `Pinterest respondio con HTTP ${res.status}`
    );
  }
  const response = data.resource_response || {};
  if (response.status && response.status !== 'success') {
    throw new Error(response.message || 'Pinterest devolvio un error');
  }
  return response.data;
}

function pinId(input) {
  const match = String(input || '').match(/\/pin\/(\d+)/) || String(input || '').match(/^(\d{8,})$/);
  return match ? match[1] : null;
}

function bestVideo(pin) {
  const list = pin?.videos?.video_list;
  if (!list) return null;
  const entries = Object.entries(list)
    .map(([key, value]) => ({ key, width: value.width || 0, url: value.url }))
    .filter((v) => v.url);
  if (!entries.length) return null;
  entries.sort((a, b) => b.width - a.width);
  const best = entries[0];
  return { url: best.url, quality: best.key, variants: entries.map((e) => ({ quality: e.key, url: e.url })) };
}

function images(pin) {
  const out = [];
  if (pin?.images?.orig?.url) out.push({ quality: 'orig', url: pin.images.orig.url, width: pin.images.orig.width, height: pin.images.orig.height });
  for (const key of ['736x', '564x', '474x', '236x']) {
    if (pin?.images?.[key]?.url) out.push({ quality: key, url: pin.images[key].url, width: pin.images[key].width, height: pin.images[key].height });
  }
  return out;
}

function normalizePin(pin) {
  const video = bestVideo(pin);
  const imgs = images(pin);
  return {
    id: pin.id || null,
    title: pin.title || pin.grid_title || pin.description || '',
    description: pin.description || '',
    link: pin.link || null,
    domain: pin.domain || null,
    creator: pin.creator
      ? { username: pin.creator.username || null, name: pin.creator.full_name || null, avatar: pin.creator.image_small_url || null }
      : null,
    type: video ? 'video' : 'image',
    video,
    images: imgs,
    image: imgs[0]?.url || null,
    download_url: video?.url || imgs[0]?.url || null,
    colors: pin.dominant_color || null,
  };
}

async function download(input) {
  const id = pinId(input);
  const isImageUrl = /i\.pinimg\.com|pinimg\.com\/.*\.(jpg|jpeg|png|webp|gif)/i.test(String(input || ''));

  if (!id && isImageUrl) {
    return {
      type: /\.(mp4|m3u8)/i.test(input) ? 'video' : 'image',
      title: 'Pinterest media',
      download_url: input,
      image: /\.(mp4|m3u8)/i.test(input) ? null : input,
      video: /\.(mp4|m3u8)/i.test(input) ? { url: input, quality: 'original' } : null,
      images: /\.(mp4|m3u8)/i.test(input) ? [] : [{ quality: 'original', url: input }],
    };
  }

  if (!id) throw new Error('Envia una URL valida de Pinterest (/pin/ID/).');

  // 1) API interna de Pinterest (funciona con pin publico).
  try {
    const pin = await resource('PinResource', { id, field_set_key: 'detailed' }, `${BASE}/pin/${id}/`);
    if (pin) return { ...normalizePin(pin), source: 'pinterest-api' };
  } catch (err) {
    console.warn('[pinterest] api fallo:', String(err.message).slice(0, 120));
  }

  // 2) Fallback: HTML del pin (og:image + videos).
  try {
    const res = await fetch(`${BASE}/pin/${id}/`, {
      headers: { 'user-agent': DEFAULT_UA, accept: 'text/html' },
      redirect: 'follow',
    });
    const html = await res.text();
    const videoMatches = [...html.matchAll(/https:\/\/v1\.pinimg\.com\/videos\/[^"'\\\s]+\.mp4/g)].map((m) => m[0]);
    const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const uniqueVideos = [...new Set(videoMatches)];

    if (uniqueVideos.length || ogImage) {
      return {
        id,
        title: ogTitle ? ogTitle[1] : '',
        type: uniqueVideos.length ? 'video' : 'image',
        video: uniqueVideos.length ? { url: uniqueVideos[0], quality: 'mp4', variants: uniqueVideos.map((u) => ({ quality: 'mp4', url: u })) } : null,
        image: ogImage ? ogImage[1] : null,
        images: ogImage ? [{ quality: 'orig', url: ogImage[1] }] : [],
        download_url: uniqueVideos[0] || (ogImage ? ogImage[1] : null),
        source: 'pinterest-html',
      };
    }
  } catch (err) {
    console.warn('[pinterest] html fallo:', String(err.message).slice(0, 120));
  }

  // 3) Fallback: oEmbed (miniatura y titulo).
  try {
    const res = await fetch(
      `${BASE}/oembed.json?url=${encodeURIComponent(`${BASE}/pin/${id}/`)}`,
      { headers: { 'user-agent': DEFAULT_UA, accept: 'application/json' } }
    );
    const data = await res.json();
    if (data && data.thumbnail_url) {
      const original = data.thumbnail_url.replace(/\/\d+x\//, '/originals/');
      return {
        id,
        title: data.title || '',
        type: 'image',
        image: original,
        images: [{ quality: 'orig', url: original }, { quality: 'preview', url: data.thumbnail_url }],
        download_url: original,
        source: 'pinterest-oembed',
      };
    }
  } catch (err) {
    console.warn('[pinterest] oembed fallo:', String(err.message).slice(0, 120));
  }

  throw new Error('No se pudo obtener el pin. Puede ser privado o la URL es incorrecta.');
}

async function search(query, count = 20) {
  if (!query) throw new Error('Falta el parametro q (texto a buscar).');
  const limit = Math.min(Math.max(parseInt(count, 10) || 20, 1), 50);

  const data = await resource(
    'BaseSearchResource',
    {
      query,
      scope: 'pins',
      page_size: Math.min(limit, 25),
      auto_correction_disabled: false,
      filters: '',
      redux_normalize_feed: true,
      rs: 'base_search_pins',
    },
    `${BASE}/search/pins/?q=${encodeURIComponent(query)}`
  );

  const results = data?.results || [];
  return results.slice(0, limit).map((pin) => ({
    id: pin.id || null,
    title: pin.title || pin.grid_title || pin.description || '',
    image: pin.images?.orig?.url || pin.images?.['736x']?.url || null,
    video: bestVideo(pin)?.url || null,
    type: bestVideo(pin) ? 'video' : 'image',
    url: /^\d+$/.test(String(pin.id || '')) ? `${BASE}/pin/${pin.id}/` : pin.link || null,
    source: pin.domain || null,
    width: pin.images?.orig?.width || null,
    height: pin.images?.orig?.height || null,
  }));
}

module.exports = { download, search, pinId };
