'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const { fetchJson } = require('../lib/http');

const PIPED_HOSTS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.astartes.nl',
  'https://pipedapi.drgns.space',
  'https://pipedapi.leptons.xyz',
  'https://piped-api.lunar.icu',
  'https://pipedapi.nosebs.ru',
];

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (err) {
  console.warn('[youtube] ffmpeg-static no disponible:', err.message);
}

function ytdlpBinary() {
  if (process.env.YTDLP_PATH) return process.env.YTDLP_PATH;
  const local = path.join(__dirname, '..', '..', 'bin', 'yt-dlp');
  if (fs.existsSync(local)) return local;
  return 'yt-dlp';
}

const os = require('os');

let cookieFilePath = null;
function resolveCookieFile() {
  if (cookieFilePath && fs.existsSync(cookieFilePath)) return cookieFilePath;
  const explicit = process.env.YOUTUBE_COOKIE_FILE || process.env.YOUTUBE_COOKIES_FILE;
  if (explicit && fs.existsSync(explicit)) { cookieFilePath = explicit; return cookieFilePath; }
  const raw = process.env.YOUTUBE_COOKIE || process.env.YOUTUBE_COOKIES;
  if (!raw) return null;
  // Si parece ruta de archivo existente, usarla directamente.
  if (fs.existsSync(raw)) { cookieFilePath = raw; return cookieFilePath; }
  // Si es contenido Netscape o texto con saltos de linea, escribir a archivo temporal.
  if (raw.includes('\n') || raw.trimStart().startsWith('#')) {
    const p = path.join(os.tmpdir(), 'youtube-cookies.txt');
    try { fs.writeFileSync(p, raw.trim() + '\n'); cookieFilePath = p; return cookieFilePath; } catch { return null; }
  }
  return null;
}

function ytdlpBaseArgs() {
  const args = ['--js-runtimes', 'node', '--no-warnings'];
  const proxy = process.env.YOUTUBE_PROXY_URL || process.env.YTDLP_PROXY || process.env.YOUTUBE_PROXY;
  if (proxy) args.push('--proxy', proxy);
  const cf = resolveCookieFile();
  if (cf) args.push('--cookies', cf);
  const raw = process.env.YOUTUBE_COOKIE || process.env.YOUTUBE_COOKIES;
  if (raw && !cf) args.push('--add-header', `Cookie: ${raw}`);
  // Mejorar compatibilidad con YouTube desde IPs de datacenter.
  args.push('--extractor-args', 'youtube:player_client=mweb,tv,web_safari');
  return args;
}

function runYtdlp(args) {
  return new Promise((resolve, reject) => {
    execFile(ytdlpBinary(), args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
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

function sanitize(name) {
  return String(name || 'audio')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'audio';
}

async function meta(id) {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const args = [...ytdlpBaseArgs(), '--skip-download', '--print', '%(title)s\t%(duration)s\t%(uploader)s', url];
  const { stdout } = await runYtdlp(args);
  const line = String(stdout || '').trim().split('\n').filter(Boolean).pop() || '';
  const [title, duration, uploader] = line.split('\t');
  return {
    title: title && title !== 'NA' ? title : id,
    duration: Number(duration) || null,
    uploader: uploader && uploader !== 'NA' ? uploader : null,
  };
}

async function resolve(id) {
  const m = await meta(id);
  return {
    videoId: id,
    title: m.title,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    duration: m.duration,
    uploader: m.uploader,
    source: 'yt-dlp',
  };
}

async function ytmp3(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');
  const data = await resolve(id);
  return {
    videoId: id,
    title: data.title,
    thumbnail: data.thumbnail,
    duration: data.duration,
    uploader: data.uploader,
    format: 'mp3',
    bitrate: '192 kbps',
    source: 'yt-dlp',
    fileName: `${sanitize(data.title || id)}.mp3`,
  };
}

async function ytmp4(input) {
  const id = extractId(input);
  if (!id) throw new Error('URL de YouTube invalida.');
  const data = await resolve(id);
  return {
    videoId: id,
    title: data.title,
    thumbnail: data.thumbnail,
    duration: data.duration,
    uploader: data.uploader,
    format: 'mp4',
    quality: '720p',
    source: 'yt-dlp',
    fileName: `${sanitize(data.title || id)}.mp4`,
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

async function downloadMp3(id, filePath) {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const args = [...ytdlpBaseArgs()];
  if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath);
  args.push('-x', '--audio-format', 'mp3', '--audio-quality', '192K', '-o', filePath, url);
  await runYtdlp(args);
}

async function downloadMp4(id, filePath) {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const args = [...ytdlpBaseArgs()];
  if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath);
  args.push('-f', 'best[height<=720][ext=mp4]/best[height<=720]/best[ext=mp4]/best', '--merge-output-format', 'mp4', '-o', filePath, url);
  await runYtdlp(args);
}

module.exports = {
  extractId,
  resolve,
  ytmp3,
  ytmp4,
  search,
  sanitize,
  downloadMp3,
  downloadMp4,
  get ffmpegPath() {
    return ffmpegPath;
  },
};