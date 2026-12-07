'use strict';

const { fetchJson } = require('./lib/http');

const HOSTS = [
  'https://discoveryprovider.audius.co',
  'https://discoveryprovider2.audius.co',
  'https://discoveryprovider3.audius.co',
];

const APP_NAME = 'APMWilker';
const CACHE_TTL = 1000 * 60 * 5;
let cache = new Map();

function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL) return hit.value;
  const value = fn();
  cache.set(key, { ts: Date.now(), value });
  if (cache.size > 60) cache.delete([...cache.keys()][0]);
  return value;
}

async function api(path) {
  let lastError = null;
  for (const host of HOSTS) {
    try {
      const data = await fetchJson(`${host}${path}${path.includes('?') ? '&' : '?'}app_name=${APP_NAME}`, { timeout: 15000 });
      return data;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Audius no responde');
}

function normalizeTrack(track) {
  if (!track) return null;
  return {
    id: track.id,
    title: track.title,
    artist: track.user?.name || track.user?.handle || 'Desconocido',
    handle: track.user?.handle || null,
    artwork: track.artwork?.['480x480'] || track.artwork?.['150x150'] || null,
    duration: track.duration || null,
    genre: track.genre || null,
    plays: track.play_count ?? null,
    permalink: track.permalink ? `https://audius.co${track.permalink}` : null,
    stream: `/api/music/stream/${track.id}`,
  };
}

const REGGAETON_QUERIES = [
  'reggaeton',
  'cancerbero',
  'neutro shorty',
  'hades 66',
  'yan block',
  'ñengo flow',
  'arcangel',
  'bad bunny',
];

async function trending(genre = 'Reggaeton', limit = 40) {
  return cached(`trending:${genre}:${limit}`, async () => {
    try {
      const data = await api(`/v1/tracks/trending?genre=${encodeURIComponent(genre)}&limit=${limit}&time=week`);
      const list = (data.data || []).map(normalizeTrack).filter(Boolean);
      if (list.length) return { genre, tracks: list };
    } catch (err) {
      console.warn('[music] trending fallo:', String(err.message).slice(0, 100));
    }
    const fallback = await search('reggaeton', limit);
    return { genre, tracks: fallback };
  });
}

async function search(query, limit = 20) {
  if (!query) throw new Error('Falta el parametro q.');
  return cached(`search:${query}:${limit}`, async () => {
    const data = await api(`/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}`);
    return (data.data || []).map(normalizeTrack).filter(Boolean);
  });
}

/** Playlist del reproductor flotante: tendencias + clasicos de reggaeton. */
async function playlist() {
  return cached('playlist:v2', async () => {
    const seen = new Set();
    const tracks = [];

    const push = (list) => {
      for (const track of list) {
        if (!track || seen.has(track.id)) continue;
        seen.add(track.id);
        tracks.push(track);
      }
    };

    try {
      const t = await trending('Reggaeton', 25);
      push(t.tracks || []);
    } catch (err) {
      console.warn('[music] playlist trending fallo:', err.message.slice(0, 80));
    }

    for (const query of REGGAETON_QUERIES.slice(0, 5)) {
      try {
        push(await search(query, 6));
      } catch {
        /* seguimos con el siguiente artista */
      }
      if (tracks.length >= 40) break;
    }

    return tracks.slice(0, 40);
  });
}

function streamUrl(trackId) {
  return `${HOSTS[0]}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=${APP_NAME}`;
}

module.exports = { trending, search, playlist, normalizeTrack, streamUrl, clearCache: () => cache.clear() };
