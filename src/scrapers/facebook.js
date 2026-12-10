'use strict';

/**
 * Descarga directa de Facebook: usa el reproductor embed publico, que expone
 * hd_src/sd_src (MP4 de fbcdn) sin necesitar una API de terceros.
 * Si el embed no entrega el enlace, se intenta snapsave.app como respaldo.
 */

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

function extractId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^\d{8,}$/.test(raw)) return raw;

  const patterns = [
    /facebook\.com\/(?:[^/?#]+\/)?videos\/(?:[^/?#]+\/)?(\d{8,})/i,
    /facebook\.com\/reels?\/(\d{8,})/i,
    /facebook\.com\/[^/?#]+\/posts\/(\d{8,})/i,
    /[?&]v=(\d{8,})/i,
    /\/video\.php\?[^#]*\bv=(\d{8,})/i,
    /"video_id"\s*:\s*"(\d{8,})"/i,
  ];
  for (const re of patterns) {
    const match = raw.match(re);
    if (match) return match[1];
  }
  return null;
}

async function resolveUrl(input) {
  let url = String(input || '').trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!/facebook\.com|fb\.watch|fb\.com/i.test(url)) {
    throw Object.assign(new Error('Envia una URL valida de Facebook.'), { status: 400 });
  }

  if (/fb\.watch|facebook\.com\/share\//i.test(url)) {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: headers(),
      signal: AbortSignal.timeout(20000),
    });
    await res.text();
    if (res.url) url = res.url;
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

/** Lee hd_src/sd_src del reproductor embed de Facebook. */
async function viaEmbed(id, referer) {
  const res = await fetch(`${FB}/video/embed?video_id=${encodeURIComponent(id)}`, {
    headers: headers({ referer: referer || `${FB}/` }),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  const html = await res.text();
  if (!html) throw new Error('el reproductor embed vino vacio');

  const hd = findUrl(html, ['hd_src', 'browser_native_hd_url', 'playable_url_quality_hd']);
  const sd = findUrl(html, ['sd_src', 'browser_native_sd_url', 'playable_url']);
  if (!hd && !sd) {
    throw new Error(
      /login|checkpoint|Inicia sesi/i.test(html)
        ? 'Facebook pide iniciar sesion para ver este video. Prueba con un video publico o define FACEBOOK_COOKIE.'
        : 'el embed no expuso un enlace MP4'
    );
  }
  return { hd, sd };
}

/** Respaldo: snapsave.app recibe la URL y devuelve el MP4 en el HTML. */
async function viaSnapsave(url) {
  const init = await fetch('https://snapsave.app/', {
    headers: headers({ accept: 'text/html,application/xhtml+xml', origin: 'https://snapsave.app', referer: 'https://snapsave.app/' }),
    signal: AbortSignal.timeout(20000),
  });
  const cookie = (init.headers.getSetCookie ? init.headers.getSetCookie() : [])
    .map((entry) => String(entry).split(';')[0])
    .join('; ');
  await init.text();

  const res = await fetch('https://snapsave.app/action.php?lang=es', {
    method: 'POST',
    headers: headers({
      accept: 'text/html,application/xhtml+xml',
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://snapsave.app',
      referer: 'https://snapsave.app/es',
      ...(cookie ? { cookie } : {}),
    }),
    body: new URLSearchParams({ url }).toString(),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`snapsave respondio HTTP ${res.status}`);

  const html = decodeUrl(await res.text());
  const match =
    html.match(/href="(https?:\/\/[^"]+\.mp4[^"]*)"/i) ||
    html.match(/"(https?:\/\/[^"]+\.mp4[^"]*)"/i);
  if (!match) {
    if (/login|checkpoint/i.test(html)) {
      throw new Error('el video es privado o Facebook pide iniciar sesion');
    }
    throw new Error('snapsave no devolvio un enlace MP4');
  }
  return match[1];
}

async function download(input) {
  const resolved = await resolveUrl(input);
  let id = extractId(resolved) || extractId(input);

  if (!id) {
    const page = await fetch(resolved, { headers: headers(), redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const html = await page.text();
    id = extractId(page.url || '') || extractId(html);
  }

  const errors = [];

  if (id) {
    try {
      const { hd, sd } = await viaEmbed(id, resolved);
      const downloadUrl = hd || sd;
      return {
        id,
        title: `Facebook video ${id}`,
        description: '',
        thumbnail: null,
        duration: null,
        hd,
        sd,
        download_url: downloadUrl,
        formats: [hd && { quality: 'hd', url: hd }, sd && { quality: 'sd', url: sd }].filter(Boolean),
        source: 'facebook',
      };
    } catch (err) {
      errors.push(`embed: ${err.message}`);
    }
  } else {
    errors.push('no se encontro el ID del video en el enlace');
  }

  try {
    const videoUrl = await viaSnapsave(resolved);
    return {
      id: id || String(Date.now()),
      title: 'Facebook Video',
      description: '',
      thumbnail: null,
      duration: null,
      hd: videoUrl,
      sd: null,
      download_url: videoUrl,
      formats: [{ quality: 'hd', url: videoUrl }],
      source: 'snapsave.app',
    };
  } catch (err) {
    errors.push(`snapsave: ${err.message}`);
  }

  throw Object.assign(
    new Error(`No se pudo descargar el video de Facebook (${errors.join(' | ')}). Usa un enlace /videos/, /reel/ o /watch/?v= de un video publico.`),
    { status: 502 }
  );
}

module.exports = { download, extractId };
