'use strict';

/**
 * Descarga directa de Facebook: resuelve el enlace (watch, reel, videos,
 * share/v, share/r, fb.watch) hasta el ID del video y luego lee los MP4
 * hd_src/sd_src del reproductor publico de plugins/video.php o video/embed.
 * No necesita API de terceros ni cookies para videos publicos.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_MOBILE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const FB = 'https://www.facebook.com';
const GRAPH = 'https://graph.facebook.com/v27.0';

/* Cabeceras de navegacion real: sin ellas Facebook responde 400 a /share/. */
const NAV = {
  'sec-fetch-site': 'none',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-user': '?1',
  'sec-fetch-dest': 'document',
  'upgrade-insecure-requests': '1',
};

function headers(extra = {}, mobile = false) {
  const out = {
    'user-agent': mobile ? UA_MOBILE : UA,
    'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    referer: `${FB}/`,
    ...extra,
  };
  if (process.env.FACEBOOK_COOKIE) out.cookie = process.env.FACEBOOK_COOKIE;
  return out;
}

const ID_PATTERNS = [
  /facebook\.com\/reels?\/(\d{8,})/i,
  /facebook\.com\/(?:[^/?#]+\/)?videos\/(?:[^/?#]+\/)?(\d{8,})/i,
  /facebook\.com\/[^/?#]+\/posts\/(\d{8,})/i,
  /facebook\.com\/r\/(\d{8,})/i,
  /[?&]v=(\d{8,})/i,
  /[?&]video_id=(\d{8,})/i,
  /video\.php\?[^#]*\bid=(\d{8,})/i,
  /"video_id"\s*:\s*"(\d{8,})"/i,
  /"videoId"\s*:\s*"?(\d{8,})"?/i,
];

function extractId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^\d{8,}$/.test(raw)) return raw;

  for (const re of ID_PATTERNS) {
    const match = raw.match(re);
    if (match) return match[1];
  }
  return null;
}

function isFacebook(url) {
  return /(?:\/\/|\.)(?:facebook\.com|fb\.watch|fb\.com|fb\.me)(?:\/|:|$)/i.test(url);
}

function decodeUrl(value) {
  return String(value || '')
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

/**
 * Facebook guarda los MP4 dentro de JSON que a veces viene doblemente escapado
 * (\"browser_native_hd_url\":\"https:\\/\\/...\"). Se deshace dos niveles para
 * que los nombres de los campos se puedan leer con un regex normal.
 */
function normalize(text) {
  let out = String(text || '');
  for (let pass = 0; pass < 2; pass += 1) out = decodeUrl(out.replace(/\\"/g, '"'));
  return out;
}

/** Detecta un enlace de publicacion de grupo (su ID no es un ID de video). */
function groupPost(value) {
  const text = decodeUrl(String(value || ''));
  const match = text.match(/facebook\.com\/groups\/([^/"'?#]+)\/posts\/(\d{8,})/i);
  return match ? `${FB}/groups/${match[1]}/posts/${match[2]}/` : null;
}

/**
 * La API publica oembed de Facebook resuelve los enlaces cortos (fb.watch,
 * share) al video real sin sesion, porque Facebook manda los cortos a login.
 * Devuelve el enlace canonico y el titulo del video.
 */
async function viaOembed(url) {
  try {
    const res = await fetch(`${GRAPH}/oembed_video?url=${encodeURIComponent(url)}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const html = String(data.html || '');
    const cite = html.match(/cite="([^"]+)"/i);
    const href = html.match(/data-href="([^"]+)"/i);
    const link = decodeUrl(cite ? cite[1] : href ? href[1] : '').replace(/&amp;/g, '&');
    if (!/facebook\.com\//i.test(link) || link === url) return null;
    /* El texto del video suele ir en <p>; si falta, en el enlace del bloque. */
    const title = html.match(/<p>([^<]+)<\/p>/i) || html.match(/<a [^>]*>([^<]+)<\/a>/i);
    return { link, title: title ? decodeUrl(title[1]).replace(/\s+/g, ' ').trim() || null : null };
  } catch {
    return null;
  }
}

/**
 * Abre un enlace de Facebook con cabeceras moviles. Sigue las redirecciones
 * a mano para detectar el muro de login (sobre todo en los enlaces fb.watch).
 */
async function loadPage(url) {
  let current = url;
  for (let hop = 0; hop < 8; hop += 1) {
    const res = await fetch(current, {
      headers: headers(NAV, true),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      const next = new URL(location, current).toString();
      await res.body?.cancel?.();
      if (/\/(?:login|checkpoint)(?:\/|\?|$)/i.test(new URL(next).pathname)) {
        throw Object.assign(
          new Error(
            'Facebook pide iniciar sesion para abrir este enlace. Usa el enlace directo del video (reel o watch) o define FACEBOOK_COOKIE.'
          ),
          { status: 422 }
        );
      }
      if (next === current) break;
      current = next;
      continue;
    }

    const html = await res.text();
    return { finalUrl: current, status: res.status, html };
  }
  throw Object.assign(new Error('el enlace de Facebook no termino de redirigir'), { status: 422 });
}

/** Saca el ID del video desde el HTML de una pagina o del embed. */
function idFromHtml(html) {
  const text = decodeUrl(html);

  const canonical = text.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i);
  if (canonical) {
    const id = extractId(decodeUrl(canonical[1]));
    if (id) return id;
  }
  const ogUrl = text.match(/<meta[^>]+property="og:url"[^>]+content="([^"]+)"/i);
  if (ogUrl) {
    const id = extractId(decodeUrl(ogUrl[1]));
    if (id) return id;
  }

  const videoPath = text.match(/\/videos\/(?:[^"'\s<>]+\/)?(\d{8,})/i);
  if (videoPath) return videoPath[1];

  const direct = extractId(text);
  if (direct) return direct;
  return null;
}

/** Quita contadores como "29 mil reproducciones · 1,5 mil reacciones |". */
function cleanTitle(raw) {
  let title = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!title) return null;

  const parts = title.split(' | ');
  const counters =
    /reproducciones|visualizaciones|reacciones|comentarios|veces compartido|me gusta|views|plays|reactions|comments|shares|likes/i;
  while (parts.length > 1 && counters.test(parts[0]) && !counters.test(parts[1])) parts.shift();
  if (parts.length > 1 && /^facebook$/i.test(parts[parts.length - 1])) parts.pop();

  title = parts
    .join(' | ')
    .replace(/^(?:\s*\|)+|(?:\|\s*)+$/g, '')
    .trim();
  return title || null;
}

function pageMeta(html) {
  const text = decodeUrl(html);
  const title = text.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i);
  const image = text.match(/<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i);
  return {
    title: title ? cleanTitle(decodeUrl(title[1])) : null,
    thumbnail: image ? decodeUrl(image[1]) : null,
  };
}

function findUrl(html, names) {
  const found = [];
  for (const name of names) {
    const re = new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`, 'gi');
    let match;
    while ((match = re.exec(html))) {
      const value = decodeUrl(match[1]);
      if (/^https?:\/\//.test(value) && value !== 'null' && !found.includes(value)) found.push(value);
    }
  }
  return found;
}

function readUrls(html) {
  const text = normalize(html);
  const hd = findUrl(text, ['hd_src', 'browser_native_hd_url', 'playable_url_quality_hd']);
  const sd = findUrl(text, ['sd_src', 'browser_native_sd_url', 'playable_url']);
  return { hd, sd, all: [...new Set([...hd, ...sd])] };
}

/** Lee los MP4 de la pagina publica del video (reel, watch o /videos/). */
async function viaPage(url) {
  try {
    const res = await fetch(url, {
      headers: headers(NAV, false),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    const html = await res.text();
    return readUrls(html);
  } catch {
    return { hd: [], sd: [], all: [] };
  }
}

/** Lee los MP4 del reproductor plugins/video.php con el enlace del video. */
async function viaPlugin(href) {
  const res = await fetch(`${FB}/plugins/video.php?href=${encodeURIComponent(href)}`, {
    headers: headers(NAV, false),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  const html = await res.text();
  return readUrls(html);
}

/** Lee los MP4 del reproductor embed de Facebook. */
async function viaEmbed(id, referer) {
  const res = await fetch(`${FB}/video/embed?video_id=${encodeURIComponent(id)}`, {
    headers: headers({ referer: referer || `${FB}/` }, false),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  const html = await res.text();
  return readUrls(html);
}

/** Comprueba que el enlace MP4 responda de verdad antes de devolverlo. */
async function isPlayable(url) {
  const base = { 'user-agent': UA, referer: `${FB}/`, accept: '*/*' };
  for (const range of ['bytes=0-1', null]) {
    try {
      const res = await fetch(url, {
        headers: range ? { ...base, range } : base,
        redirect: 'follow',
        signal: AbortSignal.timeout(12000),
      });
      const type = res.headers.get('content-type') || '';
      const length = Number(res.headers.get('content-length')) || 0;
      await res.body?.cancel?.();
      if ((res.ok || res.status === 206) && (/video|octet-stream/i.test(type) || length > 1000)) return true;
    } catch {
      /* intenta sin range */
    }
  }
  return false;
}

/** Devuelve el primer MP4 que funcione, probando HD antes que SD. */
async function firstPlayable(urls) {
  for (const url of urls) {
    if (await isPlayable(url)) return url;
  }
  return null;
}

async function download(input) {
  let url = String(input || '').trim();
  if (!url) throw Object.assign(new Error('Envia un enlace de Facebook.'), { status: 400 });
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!isFacebook(url)) {
    throw Object.assign(new Error('Envia una URL valida de Facebook.'), { status: 400 });
  }

  let id = extractId(url);
  let pageUrl = url;
  let loaded = null;
  let shortTitle = null;

  /* Enlaces cortos (fb.watch, fb.me, share): oembed los resuelve sin sesion. */
  if (!id || /\/share\/|fb\.watch|fb\.me/i.test(url)) {
    const short = await viaOembed(url);
    if (short) {
      pageUrl = short.link;
      shortTitle = short.title;
      id = extractId(pageUrl);
    }
  }

  /* Si oembed no lo resolvio, se abre la pagina (solo sirve sin muro de login). */
  if (!id) {
    loaded = await loadPage(pageUrl);
    pageUrl = loaded.finalUrl;
    id = extractId(pageUrl) || idFromHtml(loaded.html) || id;
  }

  if (!id) {
    const group = groupPost(pageUrl) || groupPost(loaded?.html);
    const hint = group
      ? 'Ese enlace es una publicacion de un grupo de Facebook. El video de un grupo solo se ve con una sesion iniciada: define FACEBOOK_COOKIE o copia el enlace directo del video (reel o watch).'
      : /fb\.watch/i.test(url)
        ? 'Ese enlace corto de fb.watch no llevo al video (puede haber expirado o pedir sesion). Abre el video y copia el enlace del reel o de watch.'
        : 'No se encontro el ID del video en el enlace. Usa un enlace /videos/, /reel/ o /watch/?v= de un video publico.';
    throw Object.assign(new Error(hint), { status: 422 });
  }

  const meta = loaded ? pageMeta(loaded.html) : { title: shortTitle, thumbnail: null };
  const hrefs = [
    /\/reel\//i.test(pageUrl) ? `${FB}/reel/${id}/` : `${FB}/watch/?v=${id}`,
    `${FB}/watch/?v=${id}`,
    `${FB}/reel/${id}/`,
  ].filter((value, index, list) => list.indexOf(value) === index);

  const errors = [];
  const hdCandidates = [];
  const sdCandidates = [];

  for (const href of hrefs) {
    try {
      const found = await viaPlugin(href);
      hdCandidates.push(...found.hd);
      sdCandidates.push(...found.sd);
      if (hdCandidates.length || sdCandidates.length) break;
    } catch (err) {
      errors.push(`plugins: ${err.message}`);
    }
  }

  if (!hdCandidates.length && !sdCandidates.length) {
    try {
      const found = await viaEmbed(id, pageUrl);
      hdCandidates.push(...found.hd);
      sdCandidates.push(...found.sd);
    } catch (err) {
      errors.push(`embed: ${err.message}`);
    }
  }

  /* Muchos reels no salen en el reproductor, pero la pagina si trae los MP4. */
  if (!hdCandidates.length && !sdCandidates.length) {
    const pages = [pageUrl, `${FB}/watch/?v=${id}`, `${FB}/reel/${id}/`];
    for (const page of pages.filter((value, index, list) => list.indexOf(value) === index)) {
      const found = await viaPage(page);
      hdCandidates.push(...found.hd);
      sdCandidates.push(...found.sd);
      if (hdCandidates.length || sdCandidates.length) break;
    }
  }

  if (!hdCandidates.length && !sdCandidates.length) {
    errors.push('los reproductores publicos no expusieron un enlace MP4');
    throw Object.assign(
      new Error(
        `No se pudo descargar el video de Facebook (${errors.join(' | ')}). Prueba con un video publico o define FACEBOOK_COOKIE.`
      ),
      { status: 502 }
    );
  }

  const unique = (list) => [...new Set(list)];
  const hd = await firstPlayable(unique(hdCandidates));
  /* El SD se devuelve siempre que Facebook lo publique, aunque haya HD. */
  const sd = await firstPlayable(unique(sdCandidates.filter((candidate) => candidate !== hd)));
  const downloadUrl = hd || sd;

  if (!downloadUrl) {
    throw Object.assign(
      new Error('Facebook entrego enlaces MP4 pero ninguno respondio. El video puede ser privado o pedir sesion.'),
      { status: 502 }
    );
  }

  const formats = [];
  if (hd) formats.push({ quality: 'hd', url: hd });
  if (sd) formats.push({ quality: 'sd', url: sd });

  return {
    id,
    title: meta.title || `Facebook video ${id}`,
    description: '',
    thumbnail: meta.thumbnail,
    duration: null,
    hd,
    sd,
    download_url: downloadUrl,
    formats,
    source: 'facebook',
  };
}

module.exports = { download, extractId };
