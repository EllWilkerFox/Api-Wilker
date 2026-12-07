'use strict';

const { fetchJson } = require('../lib/http');
const music = require('../music');

function parse(input) {
  const match = String(input || '').match(/open\.spotify\.com\/(?:(intl-[a-z-]+)\/)?(track|album|playlist|artist)\/([A-Za-z0-9]+)/i);
  if (match) return { type: match[2].toLowerCase(), id: match[3] };
  const uri = String(input || '').match(/^spotify:(track|album|playlist|artist):([A-Za-z0-9]+)$/i);
  if (uri) return { type: uri[1].toLowerCase(), id: uri[2] };
  if (/^[A-Za-z0-9]{22}$/.test(String(input || ''))) return { type: 'track', id: String(input) };
  return null;
}

async function oembed(url) {
  try {
    return await fetchJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { timeout: 15000 });
  } catch {
    return null;
  }
}

/**
 * Empareja la pista de Spotify con el catalogo libre (Audius) para entregar
 * un MP3 descargable. No se distribuye contenido protegido por DRM: si no hay
 * equivalente libre se devuelve solo la metadata y una busqueda alternativa.
 */
async function download(input) {
  const parsed = parse(input);
  if (!parsed) throw new Error('Envia una URL valida de Spotify (open.spotify.com/track/ID).');

  const openUrl = `https://open.spotify.com/${parsed.type}/${parsed.id}`;
  const meta = await oembed(openUrl);

  const rawTitle = meta?.title || '';
  const artist = meta?.author_name || '';
  const query = [rawTitle, artist].filter(Boolean).join(' ').trim() || parsed.id;

  let match = null;
  try {
    const found = await music.search(query, 8);
    if (found.length) {
      const lowercase = query.toLowerCase();
      match =
        found.find((t) => t.title && lowercase.includes(String(t.title).toLowerCase().slice(0, 12))) || found[0];
    }
  } catch (err) {
    console.warn('[spotify] match fallo:', String(err.message).slice(0, 100));
  }

  return {
    type: parsed.type,
    spotifyId: parsed.id,
    spotifyUrl: openUrl,
    title: rawTitle || 'Spotify track',
    artist: artist || null,
    albumArt: meta?.thumbnail_url || null,
    provider: meta?.provider_name || 'Spotify',
    matched: match
      ? {
          source: 'Audius (catalogo libre)',
          title: match.title,
          artist: match.artist,
          artwork: match.artwork,
          duration: match.duration,
          stream_url: match.stream,
          download_url: `/api/music/stream/${match.id}?download=1&name=${encodeURIComponent(
            `${match.artist} - ${match.title}`.replace(/[\\/:*?"<>|]+/g, '_')
          )}`,
        }
      : null,
    note: match
      ? 'Descarga servida desde el catalogo libre emparejado por titulo y artista.'
      : 'No se encontro una version libre de esta pista. Usa /api/music/search para explorar el catalogo.',
  };
}

async function search(query, limit = 10) {
  if (!query) throw new Error('Falta el parametro q.');
  const tracks = await music.search(query, Math.min(Math.max(parseInt(limit, 10) || 10, 1), 30));
  return tracks.map((t) => ({
    title: t.title,
    artist: t.artist,
    artwork: t.artwork,
    duration: t.duration,
    genre: t.genre,
    stream_url: t.stream,
    download_url: `/api/music/stream/${t.id}?download=1&name=${encodeURIComponent(
      `${t.artist} - ${t.title}`.replace(/[\\/:*?"<>|]+/g, '_')
    )}`,
    permalink: t.permalink,
  }));
}

module.exports = { download, search, parse };
