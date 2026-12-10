'use strict';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FB = 'https://www.facebook.com';

function headers(extra = {}) {
  const out = {
    'user-agent': UA,
    'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    referer: `${FB}/`,
    ...extra,
  };
  if (process.env.FACEBOOK_COOKIE) out.cookie = process.env.FACEBOOK_COOKIE;
  return out;
}

function videoIdFrom(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^\d{8,}$/.test(raw)) return raw;

  const patterns = [
    /facebook\.com\/(?:[^/?#]+\/)?videos\/(?:[^/?#]+\/)?(\d{8,})/i,
    /facebook\.com\/reel\/(\d{8,})/i,
    /facebook\.com\/reels\/(\d{8,})/i,
    /facebook\.com\/watch\/?\?v=(\d{8,})/i,
    /facebook\.com\/[^/?#]+\/posts\/(\d{8,})/i,
    /facebook\.com\/photo\.php\?[^#]*\bv=(\d{8,})/i,
    /[?&]v=(\d{8,})/i,
    /\/video\.php\?[^#]*\bv=(\d{8,})/i,
    /"video_id"\s*:\s*"(\d{8,})"/i,
    /"videoId"\s*:\s*"(\d{8,})"/i,
  ];
  for (const re of patterns) {
    const match = raw.match(re);
    if (match) return match[1];
  }
  return null;
}

async function resolveUrl(input) {
  let url = String(input || '').trim();
  if (!url) throw Object.assign(new Error('Envia una URL de Facebook.'), { status: 400 });
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!/facebook\.com|fb\.watch|fb\.me/i.test(url)) {
    throw Object.assign(new Error('Envia una URL valida de Facebook.'), { status: 400 });
  }

  if (/fb\.watch|facebook\.com\/share\/|fb\.me/i.test(url)) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: headers(),
        signal: AbortSignal.timeout(15000),
      });
      const text = await res.text();
      if (res.url && res.url !== url) url = res.url;
      const htmlId = videoIdFrom(text);
      if (htmlId) return `https://www.facebook.com/watch/?v=${htmlId}`;
    } catch {}
  }
  return url;
}

function decodeUrl(value) {
  return String(value || '')
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

function findUrl(html, names) {
  for (const name of names) {
    const match = html.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`, 'i'));
    if (match && match[1]) {
      const value = decodeUrl(match[1]);
      if (/^https?:\/\//.test(value) && value !== 'null') return value;
    }
  }
  return null;
}

async function getHtml(url) {
  const res = await fetch(url, {
    headers: headers({ referer: url }),
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Facebook devolvio HTTP ${res.status}`);
  return { html: await res.text(), finalUrl: res.url || url };
}

async function viaFacebook(resolved, input) {
  let id = videoIdFrom(resolved) || videoIdFrom(input);

  if (!id && /facebook\.com/i.test(resolved)) {
    try {
      const { html, finalUrl } = await getHtml(resolved);
      id = videoIdFrom(finalUrl) || videoIdFrom(html);
    } catch (e) {
      throw new Error(`Facebook bloqueo la redireccion: ${e.message}`);
    }
  }

  if (!id) throw new Error('No se encontro el ID del video (bloqueo de IP).');

  const { html } = await getHtml(`${FB}/video/embed?video_id=${encodeURIComponent(id)}`);

  if (!html) throw new Error('Facebook no devolvio el reproductor.');

  const hd = findUrl(html, ['hd_src', 'browser_native_hd_url', 'playable_url_quality_hd']);
  const sd = findUrl(html, ['sd_src', 'browser_native_sd_url', 'playable_url']);
  const dash = findUrl(html, ['dash_manifest_url', 'dash_manifest']);

  if (!hd && !sd && !dash) {
    const lower = html.toLowerCase();
    const isLogin = /login|checkpoint|inicia sesi|log in/i.test(lower);
    throw new Error(isLogin ? 'Facebook pide iniciar sesion.' : 'No se expuso un enlace MP4.');
  }

  const downloadUrl = hd || sd || dash;
  const formats = [];
  if (hd) formats.push({ quality: 'hd', url: hd });
  if (sd) formats.push({ quality: 'sd', url: sd });
  if (dash) formats.push({ quality: 'dash', url: dash });

  return {
    id,
    title: `Facebook video ${id}`,
    thumbnail: `https://graph.facebook.com/${id}/picture?type=large`,
    download_url: downloadUrl,
    formats,
    source: 'facebook-native',
  };
}

async function viaFbdown(urlOriginal) {
  const pageUrl = 'https://fbdown.net/download.php';
  
  const initRes = await fetch('https://fbdown.net/', {
    headers: headers({ referer: 'https://fbdown.net/' }),
    signal: AbortSignal.timeout(15000)
  });
  const cookies = initRes.headers.get('set-cookie') || '';
  await initRes.text();

  const body = new URLSearchParams();
  body.append('URLz', urlOriginal);

  const res = await fetch(pageUrl, {
    method: 'POST',
    headers: headers({
      'content-type': 'application/x-www-form-urlencoded',
      'origin': 'https://fbdown.net',
      'referer': 'https://fbdown.net/',
      'cookie': cookies
    }),
    body: body.toString(),
    signal: AbortSignal.timeout(20000)
  });

  const html = await res.text();

  const hdMatch = html.match(/id="hdlink"[^>]*href="([^"]+)"/i) || html.match(/href="([^"]+)"[^>]*id="hdlink"/i);
  const sdMatch = html.match(/id="sdlink"[^>]*href="([^"]+)"/i) || html.match(/href="([^"]+)"[^>]*id="sdlink"/i);

  const hd = hdMatch ? decodeUrl(hdMatch[1]) : null;
  const sd = sdMatch ? decodeUrl(sdMatch[1]) : null;

  if (!hd && !sd) throw new Error('fbdown.net no pudo extraer el video.');

  const downloadUrl = hd || sd;
  const formats = [];
  if (hd) formats.push({ quality: 'hd', url: hd });
  if (sd) formats.push({ quality: 'sd', url: sd });

  return {
    id: 'fbdown-' + Date.now(),
    title: 'Facebook video (fbdown)',
    thumbnail: null,
    download_url: downloadUrl,
    formats,
    source: 'fbdown.net',
  };
}

async function download(input) {
  let resolved = input;
  try {
    resolved = await resolveUrl(input);
  } catch (e) {
    // Si falla al resolver (ej. fb.watch), lo intentamos directo con fbdown
    resolved = input;
  }

  try {
    return await viaFacebook(resolved, input);
  } catch (errFb) {
    try {
      return await viaFbdown(resolved);
    } catch (errFbdown) {
      throw Object.assign(
        new Error(`Error FB: ${errFb.message} | Error Fallback: ${errFbdown.message}`),
        { status: 502 }
      );
    }
  }
}

module.exports = { download, videoIdFrom };