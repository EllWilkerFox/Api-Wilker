'use strict';

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (err) {
  console.warn('[youtube] ffmpeg-static no disponible:', err.message);
}

const { exec, constants } = require('youtube-dl-exec');

const YTDLP_BIN = constants.YOUTUBE_DL_PATH;

function baseOpts() {
  const opts = {
    jsRuntimes: 'node',
    noWarnings: true,
    skipDownload: true,
  };
  if (ffmpegPath) opts.ffmpegLocation = ffmpegPath;
  if (process.env.YOUTUBE_COOKIE) {
    opts.addHeader = `Cookie: ${process.env.YOUTUBE_COOKIE}`;
  }
  return opts;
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
  const opts = { ...baseOpts(), print: '%(title)s\t%(duration)s\t%(uploader)s' };
  const out = await exec(`https://www.youtube.com/watch?v=${id}`, opts);
  const line = String(out.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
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
  const opts = {
    ...baseOpts(),
    print: '%(id)s\t%(title)s\t%(duration)s\t%(uploader)s',
    flatPlaylist: true,
  };
  const out = await exec(`ytsearch${lim}:${query}`, opts);
  const lines = String(out.stdout || '').trim().split('\n').filter(Boolean);
  const list = lines
    .map((line) => {
      const [id, title, duration, uploader] = line.split('\t');
      if (!id || String(id).length !== 11) return null;
      return {
        videoId: id,
        title: title && title !== 'NA' ? title : '',
        thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        duration: Number(duration) || null,
        uploader: uploader && uploader !== 'NA' ? uploader : null,
        url: `https://www.youtube.com/watch?v=${id}`,
      };
    })
    .filter(Boolean);
  if (!list.length) throw new Error('No se pudo buscar en YouTube.');
  return list;
}

async function downloadMp3(id, filePath) {
  const opts = {
    ...baseOpts(),
    output: filePath,
    extractAudio: true,
    audioFormat: 'mp3',
    audioQuality: '192K',
    skipDownload: false,
  };
  // baseOpts sets skipDownload:true; override
  delete opts.skipDownload;
  delete opts.print;
  delete opts.flatPlaylist;
  await exec(`https://www.youtube.com/watch?v=${id}`, opts);
}

async function downloadMp4(id, filePath) {
  const opts = {
    ...baseOpts(),
    output: filePath,
    format: 'best[height<=720][ext=mp4]/best[height<=720]/best[ext=mp4]/best',
    mergeOutputFormat: 'mp4',
    skipDownload: false,
  };
  delete opts.skipDownload;
  delete opts.print;
  delete opts.flatPlaylist;
  await exec(`https://www.youtube.com/watch?v=${id}`, opts);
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
  get ytdlpPath() {
    return YTDLP_BIN;
  },
};