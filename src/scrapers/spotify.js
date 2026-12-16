'use strict';

const { fetch } = require('undici');
const youtube = require('./youtube');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HEADERS = {
  'user-agent': UA,
  'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function extractTrackId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  const m = raw.match(/track\/([A-Za-z0-9]{22})/);
  return m ? m[1] : null;
}

function extractPlaylistId(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/playlist\/([A-Za-z0-9]{22})/);
  return m ? m[1] : null;
}

function extractAlbumId(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/album\/([A-Za-z0-9]{22})/);
  return m ? m[1] : null;
}

async function getEmbedInfo(id) {
  const res = await fetch(`https://open.spotify.com/embed/track/${id}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Spotify embed HTTP ${res.status}`);
  const html = await res.text();

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const ogImageMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
  const ogDescMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);
  const durationMatch = html.match(/"duration":(\d+)/);
  const artistMatch = html.match(/"artists":\[{[^}]*"name":"([^"]+)"/);

  const title = titleMatch
    ? titleMatch[1].replace(/\|\s*Spotify\s*$/i, '').trim()
    : '';
  const [song, artistFromTitle] = title.split(' - ').map((s) => s?.trim());

  return {
    id,
    song: song || title || `Track ${id}`,
    artist: artistMatch?.[1] || artistFromTitle || '',
    thumbnail: ogImageMatch?.[1] || null,
    description: ogDescMatch?.[1] || '',
    durationMs: durationMatch ? Number(durationMatch[1]) : null,
    url: `https://open.spotify.com/track/${id}`,
  };
}

async function getPlaylistTracks(id) {
  const res = await fetch(
    `https://open.spotify.com/embed/playlist/${id}`,
    { headers: HEADERS, signal: AbortSignal.timeout(20000) }
  );
  if (!res.ok) throw new Error(`Playlist HTTP ${res.status}`);
  const html = await res.text();

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const name = titleMatch ? titleMatch[1].replace(/\|\s*Spotify\s*$/i, '').trim() : `Playlist ${id}`;

  const trackIds = [...new Set([...html.matchAll(/track\/([A-Za-z0-9]{22})/g)].map((m) => m[1]))];

  const tracks = [];
  for (const tid of trackIds.slice(0, 30)) {
    try {
      tracks.push(await getEmbedInfo(tid));
    } catch {}
  }
  return { id, name, tracks };
}

async function viaSpotifyDown(id) {
  const res = await fetch(
    `https://api.spotifydown.com/download/${id}`,
    {
      headers: {
        ...HEADERS,
        origin: 'https://spotifydown.com',
        referer: 'https://spotifydown.com/',
      },
      signal: AbortSignal.timeout(20000),
    }
  );
  if (!res.ok) throw new Error(`spotifydown HTTP ${res.status}`);
  const data = await res.json();
  if (!data?.success || !data?.link) throw new Error('spotifydown sin enlace');
  return {
    downloadUrl: data.link,
    title: data.metadata?.title || '',
    artist: data.metadata?.artists || '',
    thumbnail: data.metadata?.cover || null,
    duration: data.metadata?.duration || null,
    source: 'spotifydown',
  };
}

async function viaSpotifyDownloader(id) {
  const res = await fetch(
    `https://api.spotify-downloader.com/download/${id}`,
    {
      headers: {
        ...HEADERS,
        origin: 'https://spotify-downloader.com',
        referer: 'https://spotify-downloader.com/',
      },
      signal: AbortSignal.timeout(25000),
    }
  );
  if (!res.ok) throw new Error(`spotify-downloader HTTP ${res.status}`);
  const data = await res.json();
  const url = data?.url || data?.link || data?.download_url;
  if (!url) throw new Error('spotify-downloader sin enlace');
  return {
    downloadUrl: url,
    title: data?.title || '',
    artist: data?.artist || '',
    thumbnail: data?.thumbnail || null,
    source: 'spotify-downloader',
  };
}

async function viaYoutubeFallback(id) {
  const info = await getEmbedInfo(id);
  const query = [info.song, info.artist].filter(Boolean).join(' ').trim();
  if (!query) throw new Error('sin consulta para YouTube');

  const videos = await youtube.search(query, 1);
  const video = videos[0];
  if (!video?.videoId) throw new Error('YouTube sin resultados');

  const data = await youtube.ytmp3(video.videoId);
  if (!data?.downloadUrl) throw new Error('ytmp3 no devolvio enlace');

  return {
    downloadUrl: data.downloadUrl,
    title: info.song || data.title || video.title,
    artist: info.artist || data.artist || '',
    thumbnail: info.thumbnail,
    duration: data.duration || info.durationMs || null,
    source: 'youtube-fallback',
  };
}

async function download(input) {
  const id = extractTrackId(input);
  if (!id) {
    throw Object.assign(
      new Error('URL de Spotify inválida. Usa un enlace de /track/...'),
      { status: 400 }
    );
  }

  const motores = [
    { nombre: 'spotifydown', fn: () => viaSpotifyDown(id) },
    { nombre: 'spotify-downloader', fn: () => viaSpotifyDownloader(id) },
    { nombre: 'youtube-fallback', fn: () => viaYoutubeFallback(id) },
  ];

  const errors = [];
  for (const { nombre, fn } of motores) {
    try {
      const r = await fn();
      if (!r?.downloadUrl) throw new Error('sin downloadUrl');
      return {
        id,
        title: r.title || `Track ${id}`,
        artist: r.artist || '',
        thumbnail: r.thumbnail,
        duration: r.duration,
        download_url: r.downloadUrl,
        source: r.source,
        url: `https://open.spotify.com/track/${id}`,
      };
    } catch (e) {
      errors.push(`${nombre}: ${e.message}`);
    }
  }

  throw Object.assign(
    new Error(`No se pudo descargar el track. ${errors.join(' | ')}`),
    { status: 502 }
  );
}

async function playlist(input) {
  const id = extractPlaylistId(input);
  if (!id) {
    throw Object.assign(
      new Error('URL de playlist inválida.'),
      { status: 400 }
    );
  }
  return await getPlaylistTracks(id);
}

async function search(query, limit = 10) {
  const q = String(query || '').trim();
  if (!q) throw Object.assign(new Error('Falta el parámetro q.'), { status: 400 });

  const res = await fetch(
    `https://open.spotify.com/search/${encodeURIComponent(q)}`,
    {
      headers: {
        ...HEADERS,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  const html = await res.text();

  const ids = [...new Set([...html.matchAll(/track\/([A-Za-z0-9]{22})/g)].map((m) => m[1]))];

  const tracks = [];
  for (const tid of ids.slice(0, Math.min(limit, 10))) {
    try {
      const info = await getEmbedInfo(tid);
      tracks.push({
        id: info.id,
        title: info.song,
        artist: info.artist,
        thumbnail: info.thumbnail,
        url: info.url,
      });
    } catch {}
  }
  return tracks;
}

module.exports = {
  download,
  playlist,
  search,
  extractTrackId,
  extractPlaylistId,
  extractAlbumId,
  getEmbedInfo,
};
