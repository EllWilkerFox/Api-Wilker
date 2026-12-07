'use strict';

const { fetchJson, absolute, DEFAULT_UA } = require('../lib/http');

const TIKWM_HOSTS = ['https://www.tikwm.com', 'https://tikwm.com'];

function abs(url) {
  return absolute('https://www.tikwm.com', url);
}

function normalizeVideo(item) {
  if (!item) return null;
  return {
    id: item.video_id || item.aweme_id || item.id || null,
    title: item.title || item.desc || '',
    cover: abs(item.origin_cover || item.cover),
    duration: item.duration || null,
    createdAt: item.create_time ? new Date(item.create_time * 1000).toISOString() : null,
    author: {
      username: item.author?.unique_id || null,
      nickname: item.author?.nickname || null,
      avatar: abs(item.author?.avatar),
    },
    stats: {
      plays: item.play_count ?? null,
      likes: item.digg_count ?? null,
      comments: item.comment_count ?? null,
      shares: item.share_count ?? null,
    },
    video: {
      no_watermark: abs(item.play),
      hd: abs(item.hdplay),
      watermark: abs(item.wmplay),
    },
    music: item.music_info
      ? {
          title: item.music_info.title || null,
          author: item.music_info.author || null,
          url: abs(item.music_info.play || item.music),
        }
      : item.music
        ? { title: item.music, author: null, url: abs(item.music) }
        : null,
    images: Array.isArray(item.images) ? item.images.map(abs) : [],
  };
}

async function download(url) {
  if (!url || !/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(String(url))) {
    throw new Error('Envia una URL valida de TikTok.');
  }

  let lastError = null;
  for (const host of TIKWM_HOSTS) {
    try {
      const api = `${host}/api/?url=${encodeURIComponent(url)}&hd=1`;
      const data = await fetchJson(api, { timeout: 25000 });
      if (data.code !== 0 || !data.data) {
        lastError = new Error(data.msg || 'TikTok no devolvio datos');
        continue;
      }
      const normalized = normalizeVideo(data.data);
      if (!normalized) {
        lastError = new Error('Respuesta de TikTok vacia');
        continue;
      }
      return normalized;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error('No se pudo descargar el video: ' + String(lastError?.message || 'servicio no disponible').slice(0, 160));
}

function normalizeSearchItem(item) {
  const videoUrl =
    item.play && item.play.includes('tiktok')
      ? item.play
      : item.video_id
        ? `https://www.tiktok.com/@${item.author?.unique_id || 'user'}/video/${item.video_id}`
        : null;
  return {
    id: item.video_id || item.id || null,
    title: item.title || '',
    cover: abs(item.cover || item.origin_cover),
    duration: item.duration || null,
    url: videoUrl,
    author: {
      username: item.author?.unique_id || null,
      nickname: item.author?.nickname || null,
    },
    stats: {
      plays: item.play_count ?? null,
      likes: item.digg_count ?? null,
      comments: item.comment_count ?? null,
    },
    download_url: abs(item.play),
  };
}

async function search(query, count = 12) {
  if (!query) throw new Error('Falta el parametro q (texto a buscar).');
  const limit = Math.min(Math.max(parseInt(count, 10) || 12, 1), 30);

  let lastError = null;
  for (const host of TIKWM_HOSTS) {
    try {
      const url = `${host}/api/feed/search?keywords=${encodeURIComponent(query)}&count=${limit}&region=US`;
      const res = await fetch(url, {
        headers: {
          'user-agent': DEFAULT_UA,
          accept: 'application/json, text/plain, */*',
          referer: 'https://tikwm.com/',
          'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
        },
      });
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        lastError = new Error(
          /just a moment|cloudflare/i.test(text)
            ? 'TikTok bloqueo la busqueda desde este servidor (anti-bot). Intenta de nuevo o usa /api/download/tiktok con la URL.'
            : 'TikTok devolvio una respuesta invalida.'
        );
        continue;
      }
      if (data.code !== 0) {
        lastError = new Error(data.msg || 'Busqueda sin resultados');
        continue;
      }
      const list = data.data?.videos || data.data || [];
      return list.slice(0, limit).map(normalizeSearchItem).filter((v) => v.id || v.cover);
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(String(lastError?.message || 'Busqueda de TikTok no disponible.').slice(0, 200));
}

module.exports = { download, search, normalizeVideo };
