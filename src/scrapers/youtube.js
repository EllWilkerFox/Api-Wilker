'use strict';

const { fetchJson } = require('../lib/http');
const savetube = require('./savetube');
const gendownload = require('./gendownload');
const y2mate = require('./y2mate');

const PIPED_HOSTS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.astartes.nl',
  'https://pipedapi.drgns.space',
  'https://pipedapi.leptons.xyz',
  'https://piped-api.lunar.icu',
  'https://pipedapi.nosebs.ru',
];

function extractId(input) {
  if (!input) return null;
  const raw = String(input).trim();
  const patterns = [
    /(?:v=|\/shorts\/|youtu\.be\/|\/embed\/|\/v\/|\/live\/)([A-Za-z0-9_-]{11})/,
    /^([A-Za-z0-9_-]{11})$/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m) return m[1];
  }
  return null;
}

function sanitize(name) {
  return String(name || 'audio')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'audio';
}

// Errores del propio YouTube/SaveTube en los que ningun motor podra convertir
// el video (directos, estrenos en proceso, privados, eliminados...).
const PERMANENT_ERROR =
  /processing this video|video unavailable|not available|private video|members-only|removed by the uploader|does not exist|could not fetch this link/i;

function permanentError(err) {
  if (!PERMANENT_ERROR.test(String(err?.message || ''))) return null;
  return new Error(
    'No se puede descargar este video: YouTube aun lo esta procesando (o es un directo/privado). Intenta con otro enlace.'
  );
}

function buildInfo(videoId, format, data) {
  const isAudio = format === 'mp3';
  return {
    videoId,
    title: data.title || `Video ${videoId}`,
    thumbnail: data.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: data.duration ?? null,
    uploader: data.uploader || null,
    format,
    bitrate: isAudio ? '128 kbps' : null,
    quality: isAudio ? null : data.quality || '720p',
    source: data.source || 'external-service',
    downloadUrl: data.downloadUrl,
    fileName: `${sanitize(data.title || videoId)}.${format}`,
    _externalNote: data._externalNote || 'Descargado via servicio externo',
  };
}

async function ytmp3(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  // 1) SaveTube API (scraper principal de audio)
  try {
    const st = await savetube.ytmp3(id);
    if (st && st.downloadUrl) return { ...st, _externalNote: 'Descargado via SaveTube' };
  } catch (e) {
    console.warn('[youtube] savetube mp3 failed:', e.message);
    const fatal = permanentError(e);
    if (fatal) throw fatal;
  }

  // 2) GenDownload (convierte en sus servidores)
  try {
    const gd = await gendownload.download(id, 'mp3');
    if (gd && gd.downloadUrl) return { ...gd, _externalNote: 'Descargado via GenDownload' };
  } catch (e) {
    console.warn('[youtube] gendownload mp3 failed:', e.message);
    const fatal = permanentError(e);
    if (fatal) throw fatal;
  }

  // 3) y2mate.gs (scraper de la web)
  try {
    const ym = await y2mate.ytaudio(id);
    if (ym && ym.downloadUrl) return { ...ym, _externalNote: 'Descargado via y2mate' };
  } catch (e) {
    console.warn('[youtube] y2mate mp3 failed:', e.message);
  }

  // 3) Servicios externos de respaldo
  try {
    const external = await tryExternalDownload('mp3', id);
    if (external) return external;
  } catch (e) {
    console.warn('[youtube] external download failed:', e.message);
  }

  throw new Error('No se pudo descargar el audio de YouTube.');
}

async function ytmp4(input, quality) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  // 1) SaveTube (video) con la calidad pedida
  try {
    const st = await savetube.download(id, 'mp4', quality);
    if (st && st.downloadUrl) return { ...st, _externalNote: 'Descargado via SaveTube' };
  } catch (e) {
    console.warn('[youtube] savetube mp4 failed:', e.message);
    const fatal = permanentError(e);
    if (fatal) throw fatal;
  }

  // 2) GenDownload (convierte en sus servidores)
  try {
    const gd = await gendownload.download(id, 'mp4', quality);
    if (gd && gd.downloadUrl) return { ...gd, _externalNote: 'Descargado via GenDownload' };
  } catch (e) {
    console.warn('[youtube] gendownload mp4 failed:', e.message);
    const fatal = permanentError(e);
    if (fatal) throw fatal;
  }

  // 3) y2mate.gs (scraper de la web, 720p)
  try {
    const ym = await y2mate.ytvideo(id);
    if (ym && ym.downloadUrl) return { ...ym, _externalNote: 'Descargado via y2mate' };
  } catch (e) {
    console.warn('[youtube] y2mate mp4 failed:', e.message);
  }

  // 3) Servicios externos de respaldo
  try {
    const external = await tryExternalDownload('mp4', id);
    if (external) return external;
  } catch (e) {
    console.warn('[youtube] external mp4 download failed:', e.message);
  }

  throw new Error('No se pudo descargar el video de YouTube.');
}

async function tryExternalDownload(format, videoId) {
  // Priority 1: SaverAPI (requiere API key)
  if (process.env.EXTERNAL_DOWNLOAD_API_KEY) {
    try {
      const baseUrl = process.env.EXTERNAL_DOWNLOAD_BASE || 'https://saverapi.net/api';
      const endpoint = format === 'mp3' ? '/mp3' : '/video';
      const body = format === 'mp3'
        ? { url: `https://www.youtube.com/watch?v=${videoId}` }
        : { url: `https://www.youtube.com/watch?v=${videoId}`, format: 'mp4' };

      const fetch = require('undici');
      const { POST } = fetch;
      const res = await POST(`${baseUrl}${endpoint}`, {
        headers: {
          'x-api-key': process.env.EXTERNAL_DOWNLOAD_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      const data = await res.body.json();
      if (!res.ok || !data || !data.downloadUrl) {
        throw new Error(data?.error || 'External service returned no download URL');
      }

      return buildInfo(videoId, format, {
        title: data.title,
        thumbnail: data.thumbnail,
        duration: data.duration,
        uploader: data.uploader,
        downloadUrl: data.downloadUrl,
        source: 'saverapi',
        _externalNote: 'Descargado via servicio externo (SaverAPI)',
      });
    } catch (e) {
      console.warn('[youtube] SaverAPI external download error:', e.message);
    }
  }

  // Priority 2: yt2mate-style sites
  try {
    const result = format === 'mp3'
      ? await tryY2MateMp3(videoId)
      : await tryY2MateMP4(videoId);
    if (result && result.downloadUrl) {
      return buildInfo(videoId, format, {
        ...result,
        source: 'yt2mate-style',
        _externalNote: 'Descargado via yt2mate-style scraper',
      });
    }
  } catch (e) {
    console.warn('[youtube] yt2mate-style download failed:', e.message);
  }

  // Priority 3: otros sitios gratuitos
  try {
    const result = await tryKeep2shareOrSimilar(videoId, format);
    if (result && result.downloadUrl) {
      return buildInfo(videoId, format, {
        ...result,
        source: 'keep2share-style',
        _externalNote: 'Descargado via sitio de descarga alternativo',
      });
    }
  } catch (e) {
    console.warn('[youtube] keep2share-style download failed:', e.message);
  }

  return null;
}

async function tryY2MateMp3(videoId) {
  const sites = [
    'https://yt2mate.com/api/convert',
    'https://savefrom.net/y2mate',
    'https://ytmp3api.com/api/convert',
  ];

  for (const site of sites) {
    try {
      const fetch = require('undici');
      const { POST } = fetch;
      const res = await POST(site, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}`, format: 'mp3' }),
      });
      if (res.ok) {
        const data = await res.body.json();
        if (data && data.downloadUrl) {
          return {
            title: data.title || `Video ${videoId}`,
            downloadUrl: data.downloadUrl,
            duration: data.duration || null,
            uploader: data.uploader || null,
          };
        }
      }
    } catch {
      // siguiente sitio
    }
  }
  return null;
}

async function tryY2MateMP4(videoId) {
  const sites = [
    'https://yt2mate.com/api/convert',
    'https://savefrom.net/y2mate',
    'https://vidpwn.com/api',
  ];

  for (const site of sites) {
    try {
      const fetch = require('undici');
      const { POST } = fetch;
      const res = await POST(site, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}`, format: 'mp4', quality: '720' }),
      });
      if (res.ok) {
        const data = await res.body.json();
        if (data && data.downloadUrl) {
          return {
            title: data.title || `Video ${videoId}`,
            downloadUrl: data.downloadUrl,
            duration: data.duration || null,
            uploader: data.uploader || null,
          };
        }
      }
    } catch {
      // siguiente sitio
    }
  }
  return null;
}

async function tryKeep2shareOrSimilar(videoId, format) {
  const sites = format === 'mp3'
    ? ['https://mp3juices.cc/api/convert', 'https://convert2mp3.net/api']
    : ['https://convert2mp4.net/api', 'https://ytmp4api.com/api'];

  for (const site of sites) {
    try {
      const fetch = require('undici');
      const { POST } = fetch;
      const res = await POST(site, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}`, format }),
      });
      if (res.ok) {
        const data = await res.body.json();
        if (data && data.downloadUrl) {
          return {
            title: data.title || `Video ${videoId}`,
            downloadUrl: data.downloadUrl,
            duration: data.duration || null,
            uploader: data.uploader || null,
          };
        }
      }
    } catch {
      // siguiente sitio
    }
  }
  return null;
}

/**
 * Analiza un enlace de YouTube y devuelve la informacion del video y los
 * formatos de audio/video disponibles, con la calidad soportada.
 */
async function info(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  try {
    const data = await savetube.getInfo(id);
    return { ...data, source: 'savetube' };
  } catch (e) {
    console.warn('[youtube] savetube info failed:', e.message);
  }

  // Respaldo: metadatos desde Piped (solo info, sin enlaces de descarga).
  for (const host of PIPED_HOSTS) {
    try {
      const data = await fetchJson(`${host}/streams/${id}`, { timeout: 15000 });
      if (!data || !data.title) continue;
      return {
        videoId: id,
        title: data.title || `Video ${id}`,
        thumbnail: data.thumbnailUrl || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        duration: data.duration ?? null,
        durationLabel: null,
        uploader: data.uploader || null,
        audio: savetube.AUDIO_QUALITIES.map((q) => ({ quality: q, ext: 'mp3', bitrate: `${q} kbps`, label: `MP3 ${q} kbps` })),
        video: savetube.VIDEO_QUALITIES.map((h) => ({ quality: `${h}p`, height: Number(h), ext: 'mp4', label: `MP4 ${h}p` })),
        source: 'piped',
      };
    } catch {
      // siguiente host
    }
  }

  throw new Error('No se pudo obtener la informacion del video de YouTube.');
}

async function search(query, limit = 20) {
  if (!query) throw new Error('Falta el parametro q.');
  const lim = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
  let lastError = null;
  for (const host of PIPED_HOSTS) {
    try {
      const data = await fetchJson(`${host}/search?q=${encodeURIComponent(query)}&filter=videos`, { timeout: 15000 });
      const items = data?.items || data?.results || [];
      const list = items
        .map((it) => {
          const id = it.url ? String(it.url).match(/v=([A-Za-z0-9_-]{11})/)?.[1] || String(it.url).split('/').pop() : it.id;
          if (!id || String(id).length !== 11) return null;
          return {
            videoId: id,
            title: it.title || '',
            thumbnail: it.thumbnail || (it.thumbnails && it.thumbnails[0]?.url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            duration: it.duration || null,
            uploader: it.uploaderName || it.uploader || null,
            views: it.views ?? null,
            url: `https://www.youtube.com/watch?v=${id}`,
          };
        })
        .filter(Boolean)
        .slice(0, lim);
      if (list.length) return list;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('No se pudo buscar en YouTube.');
}

module.exports = {
  extractId,
  ytmp3,
  ytmp4,
  info,
  search,
  sanitize,
};
