'use strict';

const { fetchJson, request } = require('../lib/http');

let ytdl = null;
try {
  // v4 expone la API clasica (getInfo, chooseFormat, ytdl(url)).
  ytdl = require('@distube/ytdl-core');
} catch (err) {
  console.warn('[youtube] ytdl-core no disponible:', err.message);
}

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (err) {
  console.warn('[youtube] ffmpeg-static no disponible, el MP3 usara el fallback:', err.message);
}

const PIPED_HOSTS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.astartes.nl',
  'https://pipedapi.drgns.space',
  'https://pipedapi.leptons.xyz',
  'https://piped-api.lunar.icu',
  'https://pipedapi.nosebs.ru',
];

const CACHE_TTL = 1000 * 60 * 10;
const cache = new Map();

function cacheGet(id) {
  const hit = cache.get(id);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL) {
    cache.delete(id);
    return null;
  }
  return hit.value;
}

function cacheSet(id, value) {
  cache.set(id, { ts: Date.now(), value });
  if (cache.size > 200) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) cache.delete(oldest[0]);
  }
}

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

async function pipedStreams(id) {
  let lastError = null;
  for (const host of PIPED_HOSTS) {
    try {
      const data = await fetchJson(`${host}/streams/${id}`, { timeout: 15000 });
      if (data && data.title) return data;
      lastError = new Error('respuesta vacia');
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Ningun servidor de YouTube respondio');
}

function pickBestProgressive(videoStreams = []) {
  const candidates = videoStreams
    .filter(
      (v) =>
        v &&
        v.url &&
        v.mimeType === 'video/mp4' &&
        v.videoOnly === false &&
        !/hls|lbry/i.test(v.quality || '')
    )
    .map((v) => ({ ...v, height: parseInt(String(v.quality).replace(/\D/g, ''), 10) || 0 }))
    .sort((a, b) => b.height - a.height);
  return candidates[0] || null;
}

async function resolve(id) {
  const cached = cacheGet(id);
  if (cached) return cached;

  const result = {
    videoId: id,
    title: '',
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    duration: null,
    uploader: null,
    views: null,
    publishDate: null,
    progressiveUrl: null,
    progressiveQuality: null,
    audioUrl: null,
    source: null,
  };

  // 1) Extraccion directa con ytdl-core (mejor calidad de audio).
  if (ytdl && typeof ytdl.getInfo === 'function') {
    try {
      const requestOptions = { timeout: 20000 };
      if (process.env.YOUTUBE_COOKIE) {
        requestOptions.headers = { cookie: process.env.YOUTUBE_COOKIE };
      }
      const info = await ytdl.getInfo(`https://www.youtube.com/watch?v=${id}`, { requestOptions });
      const details = info.videoDetails || {};
      result.title = details.title || result.title;
      result.duration = Number(details.lengthSeconds) || null;
      result.uploader = details.author?.name || details.ownerChannelName || null;
      result.thumbnail = details.thumbnails?.slice(-1)[0]?.url || result.thumbnail;
      const audio = ytdl.chooseFormat(info.formats, { quality: 'highestaudio', filter: 'audioonly' });
      if (audio && audio.url) {
        result.audioUrl = audio.url;
        result.source = 'ytdl-core';
      }
      const progressive = (info.formats || []).find((f) => f.hasAudio && f.hasVideo && f.container === 'mp4');
      if (progressive && progressive.url) {
        result.progressiveUrl = progressive.url;
        result.progressiveQuality = progressive.qualityLabel || 'mp4';
      }
    } catch (err) {
      result.ytdlError = String(err.message || err).slice(0, 200);
      console.warn('[youtube] ytdl-core fallo para', id, '-', result.ytdlError.slice(0, 120));
    }
  }

  // 2) Fallback a instancias Piped (funcionan desde servidores/datacenters).
  if (!result.progressiveUrl) {
    try {
      const data = await pipedStreams(id);
      result.title = result.title || data.title || id;
      result.duration = result.duration || data.duration || null;
      result.uploader = result.uploader || data.uploader || null;
      result.thumbnail = data.thumbnailUrl || result.thumbnail;
      result.views = data.views ?? null;
      result.publishDate = data.uploadDate || null;
      const best = pickBestProgressive(data.videoStreams || []);
      if (best) {
        result.progressiveUrl = best.url;
        result.progressiveQuality = best.quality;
        result.source = result.source || 'piped';
      }
    } catch (err) {
      if (!result.audioUrl) {
        const botCheck = /bot|sign in|cookies|login/i.test(`${result.ytdlError || ''} ${err.message || ''}`);
        throw new Error(
          botCheck
            ? 'YouTube esta pidiendo verificacion desde la IP de este servidor. Ejecuta la API en una conexion residencial (tu PC) o define YOUTUBE_COOKIE con las cookies de una cuenta de YouTube.'
            : 'No se pudo leer el video de YouTube: ' + String(err.message).slice(0, 140)
        );
      }
    }
  }

  if (!result.title && !result.progressiveUrl && !result.audioUrl) {
    throw new Error('Video no encontrado o privado.');
  }

  cacheSet(id, result);
  return result;
}

async function ytmp4(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  const data = await resolve(id);
  let url = data.progressiveUrl;
  let quality = data.progressiveQuality || 'mp4';

  if (!url && data.audioUrl) {
    throw new Error('Este video no tiene pista de video progresiva. Prueba con otro enlace.');
  }

  if (!url) {
    // ultimo recurso: formato mp4 con video de piped aunque no tenga audio
    const piped = await pipedStreams(id);
    const anyMp4 = (piped.videoStreams || [])
      .filter((v) => v.mimeType === 'video/mp4' && v.url && !/hls|lbry/i.test(v.quality || ''))
      .sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0))[0];
    if (!anyMp4) throw new Error('No se encontro una pista MP4 para este video.');
    url = anyMp4.url;
    quality = anyMp4.quality;
  }

  return {
    videoId: id,
    title: data.title,
    thumbnail: data.thumbnail,
    duration: data.duration,
    uploader: data.uploader,
    format: 'mp4',
    quality,
    source: data.source,
    video_url: url,
  };
}

async function ytmp3(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  const data = await resolve(id);
  const audioSource = data.audioUrl || data.progressiveUrl;
  if (!audioSource) throw new Error('No se encontro una pista de audio para este video.');

  return {
    videoId: id,
    title: data.title,
    thumbnail: data.thumbnail,
    duration: data.duration,
    uploader: data.uploader,
    format: 'mp3',
    bitrate: '192 kbps',
    source: data.source || 'piped',
    audioSource,
    fileName: `${sanitize(data.title || id)}.mp3`,
  };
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

function sanitize(name) {
  return String(name || 'audio')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'audio';
}

/** Devuelve el stream de audio remoto para alimentar a ffmpeg. */
async function audioSourceFor(input) {
  const info = await ytmp3(input);
  return info;
}

async function probeAudio(url) {
  const res = await request(url, { method: 'HEAD', timeout: 15000 });
  return res.ok;
}

module.exports = {
  extractId,
  resolve,
  ytmp3,
  ytmp4,
  search,
  audioSourceFor,
  sanitize,
  probeAudio,
  get ffmpegPath() {
    return ffmpegPath;
  },
};
