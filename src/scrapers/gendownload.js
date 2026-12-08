'use strict';

// Motor de respaldo para YouTube via GenDownload (gendownload.com).
// Su API es publica y no requiere clave. El servicio descarga y mezcla en sus
// servidores, por lo que tambien funciona desde IPs de datacenter cuando
// SaveTube no puede convertir un video.

const API_URL = 'https://gendownload.com/api/extract';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
  origin: 'https://gendownload.com',
  referer: 'https://gendownload.com/',
  'user-agent': UA,
};

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function extractId(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (YT_ID_RE.test(s)) return s;
  const m = s.match(
    /(?:v=|\/shorts\/|youtu\.be\/|\/embed\/|\/v\/|\/live\/)([a-zA-Z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

async function postJson(url, body, timeout = 22000) {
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
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function heightOf(format) {
  const n = parseInt(String(format.label || ''), 10);
  return Number.isFinite(n) ? n : 0;
}

function pickVideo(formats, quality) {
  const videos = (formats || []).filter((f) => f.type === 'video' && f.url);
  if (!videos.length) return null;
  const want = Number(quality) || 720;
  const exact = videos.find((f) => heightOf(f) === want);
  if (exact) return exact;
  const lower = videos
    .filter((f) => heightOf(f) && heightOf(f) <= want)
    .sort((a, b) => heightOf(b) - heightOf(a));
  if (lower.length) return lower[0];
  const higher = videos.filter((f) => heightOf(f)).sort((a, b) => heightOf(a) - heightOf(b));
  return higher[0] || videos[0];
}

function sanitize(name) {
  return (
    String(name || 'video')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'video'
  );
}

async function extract(input, attempts = 2) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      return await postJson(API_URL, {
        url: `https://www.youtube.com/watch?v=${input}`,
      });
    } catch (e) {
      lastError = e;
      // Solo se reintenta ante fallos de red/timeout, no ante errores del servicio.
      if (!/aborted|fetch failed|network|ECONN|timeout/i.test(e.message)) throw e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  throw lastError;
}

/**
 * Obtiene los datos del video y el enlace de descarga de GenDownload.
 * @param {string} input URL o id de YouTube
 * @param {'mp3'|'mp4'} format
 * @param {string} [quality] altura deseada (144..2160)
 */
async function download(input, format = 'mp4', quality) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');

  const isAudio = format === 'mp3';
  const data = await extract(id);

  const formats = Array.isArray(data?.formats) ? data.formats : [];
  const chosen = isAudio
    ? formats.find((f) => f.type === 'audio' && f.url)
    : pickVideo(formats, quality);
  if (!chosen || !chosen.url) {
    throw new Error('GenDownload no devolvio un formato descargable.');
  }

  return {
    videoId: id,
    title: data.title || `Video ${id}`,
    thumbnail: data.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    duration: data.duration ?? null,
    uploader: data.author || data.uploader || null,
    format,
    bitrate: isAudio ? '128 kbps' : null,
    quality: isAudio ? null : `${heightOf(chosen) || 360}p`,
    source: 'gendownload',
    downloadUrl: chosen.url,
    fileName: `${sanitize(data.title || id)}.${format}`,
  };
}

module.exports = { download, extractId };
