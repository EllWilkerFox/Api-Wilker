'use strict';

const fs = require('fs');
const path = require('path');
const savetube = require('./savetube');
const gendownload = require('./gendownload');
const y2mate = require('./y2mate');

const CACHE_DIR = path.join(__dirname, '..', 'cache', 'audio');
const CACHE_TTL = 30 * 60 * 1000;

try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

const cache = new Map();

function cacheKey(id, format) {
  return `${id}_${format}`;
}

function cacheGet(id, format) {
  const key = cacheKey(id, format);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL) {
    cache.delete(key);
    try { fs.unlinkSync(entry.file); } catch {}
    return null;
  }
  if (!fs.existsSync(entry.file)) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function cacheSet(id, format, file, data) {
  const key = cacheKey(id, format);
  const old = cache.get(key);
  if (old) { try { fs.unlinkSync(old.file); } catch {} }
  cache.set(key, { ts: Date.now(), file, data });
}

async function descargarYCachear(url, id, format, data) {
  const file = path.join(CACHE_DIR, `${id}_${format}_${Date.now()}.${format}`);
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('Archivo vacío');
  fs.writeFileSync(file, buf);
  cacheSet(id, format, file, data);
  return { file, size: buf.length };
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

const PERMANENT_ERROR =
  /processing this video|video unavailable|not available|private video|members-only|removed by the uploader|does not exist|could not fetch this link/i;

function permanentError(err) {
  if (!PERMANENT_ERROR.test(String(err?.message || ''))) return null;
  return new Error('No se puede descargar este video: YouTube aún lo está procesando (o es un directo/privado).');
}

function wrap(fn, ms, nombre) {
  return Promise.race([
    fn(),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${nombre}`)), ms)),
  ]);
}

async function raceMotores(motores) {
  return Promise.race(
    motores.map(async ({ nombre, fn, timeout }) => {
      try {
        const result = await wrap(fn, timeout, nombre);
        if (result?.downloadUrl) return { ...result, motor: nombre };
        throw new Error('sin URL');
      } catch (e) {
        throw Object.assign(e, { motor: nombre });
      }
    })
  );
}

async function ytmp3(input, opts = {}) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube inválida.');

  const cached = cacheGet(id, 'mp3');
  if (cached) {
    return {
      ...cached.data,
      videoId: id,
      cached: true,
      localFile: cached.file,
      localSize: fs.statSync(cached.file).size,
      source: cached.data.source || 'cache',
      _externalNote: 'Desde cache del servidor',
    };
  }

  let resultado = null;
  try {
    resultado = await raceMotores([
      { nombre: 'gendownload', timeout: 18000, fn: () => gendownload.download(id, 'mp3') },
      { nombre: 'savetube',   timeout: 12000, fn: () => savetube.ytmp3(id) },
      { nombre: 'y2mate',     timeout: 20000, fn: () => y2mate.ytaudio(id) },
    ]);
  } catch {
    for (const { nombre, fn } of [
      { nombre: 'savetube',   fn: () => savetube.ytmp3(id) },
      { nombre: 'gendownload', fn: () => gendownload.download(id, 'mp3') },
      { nombre: 'y2mate',     fn: () => y2mate.ytaudio(id) },
    ]) {
      try {
        const r = await fn();
        if (r?.downloadUrl) { resultado = { ...r, motor: nombre }; break; }
      } catch (e) {
        const fatal = permanentError(e);
        if (fatal) throw fatal;
      }
    }
  }

  if (!resultado?.downloadUrl) throw new Error('No se pudo descargar el audio.');

  if (opts.cachear) {
    try {
      const { file, size } = await descargarYCachear(resultado.downloadUrl, id, 'mp3', resultado);
      return { ...resultado, cached: false, localFile: file, localSize: size };
    } catch {
      return resultado;
    }
  }

  return resultado;
}

async function ytmp4(input, quality) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube inválida.');

  for (const { nombre, fn } of [
    { nombre: 'savetube',   fn: () => savetube.download(id, 'mp4', quality) },
    { nombre: 'gendownload', fn: () => gendownload.download(id, 'mp4', quality) },
    { nombre: 'y2mate',     fn: () => y2mate.ytvideo(id) },
  ]) {
    try {
      const r = await fn();
      if (r?.downloadUrl) return { ...r, motor: nombre };
    } catch (e) {
      const fatal = permanentError(e);
      if (fatal) throw fatal;
    }
  }
  throw new Error('No se pudo descargar el video.');
}

module.exports = { extractId, ytmp3, ytmp4, permanentError };