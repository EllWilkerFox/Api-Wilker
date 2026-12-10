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
        signal: AbortSignal.timeout(10000),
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
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { html: await res.text(), finalUrl: res.url || url };
}

async function viaFacebook(resolved, input) {
  let id = videoIdFrom(resolved) || videoIdFrom(input);

  if (!id && /facebook\.com/i.test(resolved)) {
    const { html, finalUrl } = await getHtml(resolved);
    id = videoIdFrom(finalUrl) || videoIdFrom(html);
  }

  if (!id) throw new Error('No se encontro el ID.');

  const { html } = await getHtml(`${FB}/video/embed?video_id=${encodeURIComponent(id)}`);

  const hd = findUrl(html, ['hd_src', 'browser_native_hd_url', 'playable_url_quality_hd']);
  const sd = findUrl(html, ['sd_src', 'browser_native_sd_url', 'playable_url']);
  const dash = findUrl(html, ['dash_manifest_url', 'dash_manifest']);

  if (!hd && !sd && !dash) {
    throw new Error('No se expuso MP4 (bloqueo de IP).');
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

async function viaCobalt(urlOriginal) {
  const apis = [
    'https://api.cobalt.tools/api/json',
    'https://co.wuk.sh/api/json'
  ];

  for (const api of apis) {
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': UA
        },
        body: JSON.stringify({
          url: urlOriginal,
          vQuality: '720'
        }),
        signal: AbortSignal.timeout(15000)
      });

      if (!res.ok) continue;
      
      const data = await res.json();
      
      if (data.status === 'stream' || data.status === 'redirect') {
        return {
          id: 'cobalt-' + Date.now(),
          title: 'Facebook Video (Cobalt)',
          thumbnail: null,
          download_url: data.url,
          formats: [{ quality: 'hd', url: data.url }],
          source: 'cobalt',
        };
      }
      
      if (data.status === 'picker' && data.picker && data.picker.length > 0) {
        const best = data.picker[0].url;
        return {
          id: 'cobalt-' + Date.now(),
          title: 'Facebook Video (Cobalt)',
          thumbnail: null,
          download_url: best,
          formats: data.picker.map(p => ({ quality: p.type, url: p.url })),
          source: 'cobalt',
        };
      }
    } catch {}
  }

  throw new Error('Cobalt fallo o esta saturado.');
}

async function download(input) {
  let resolved = input;
  try {
    resolved = await resolveUrl(input);
  } catch {}

  try {
    return await viaFacebook(resolved, input);
  } catch (errFb) {
    try {
      return await viaCobalt(resolved);
    } catch (errCobalt) {
      throw Object.assign(
        new Error(`FB: ${errFb.message} | Cobalt: ${errCobalt.message}`),
        { status: 502 }
      );
    }
  }
}

module.exports = { download, videoIdFrom };