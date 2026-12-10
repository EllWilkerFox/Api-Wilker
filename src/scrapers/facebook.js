'use strict';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function headers(extra = {}) {
  return {
    'user-agent': UA,
    'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
    accept: 'application/json, text/plain, */*',
    origin: 'https://snapsave.app',
    referer: 'https://snapsave.app/',
    ...extra,
  };
}

function extractId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const patterns = [
    /facebook\.com\/(?:[^/?#]+\/)?videos\/(?:[^/?#]+\/)?(\d{8,})/i,
    /facebook\.com\/reel\/(\d{8,})/i,
    /facebook\.com\/reels\/(\d{8,})/i,
    /[?&]v=(\d{8,})/i,
  ];
  for (const re of patterns) {
    const match = raw.match(re);
    if (match) return match[1];
  }
  return null;
}

async function viaSnapsave(url) {
  const init = await fetch('https://snapsave.app/', {
    headers: headers({ accept: 'text/html,application/xhtml+xml' })
  });
  const cookies = init.headers.get('set-cookie') || '';
  await init.text();

  const params = new URLSearchParams();
  params.append('url', url);

  const res = await fetch('https://snapsave.app/action.php?lang=es', {
    method: 'POST',
    headers: headers({
      'content-type': 'application/x-www-form-urlencoded',
      cookie: cookies
    }),
    body: params.toString(),
    signal: AbortSignal.timeout(20000)
  });

  if (!res.ok) throw new Error(`Snapsave devolvio HTTP ${res.status}`);
  
  const html = await res.text();
  
  let videoUrl = null;

  const mp4Match = html.match(/href="(https:\/\/[^"]+\.mp4[^"]*)"/i) || 
                   html.match(/"(https:\/\/[^"]+\.mp4[^"]*)"/i);

  if (mp4Match) {
    videoUrl = mp4Match[1]
      .replace(/&amp;/g, '&')
      .replace(/\\\//g, '/');
  }

  if (!videoUrl) {
    if (html.includes('login') || html.includes('checkpoint')) {
      throw new Error('El video es privado o Facebook pide iniciar sesion.');
    }
    throw new Error('La web no devolvio un enlace MP4. Intenta con otro video.');
  }

  return {
    download_url: videoUrl,
    formats: [{ quality: 'hd', url: videoUrl }],
  };
}

async function download(input) {
  try {
    const data = await viaSnapsave(input);
    
    return {
      id: extractId(input) || String(Date.now()),
      title: 'Facebook Video',
      thumbnail: null,
      duration: null,
      hd: data.download_url,
      sd: null,
      download_url: data.download_url,
      formats: data.formats,
      source: 'snapsave.app',
    };
  } catch (e) {
    throw Object.assign(
      new Error(`Error: ${e.message}`),
      { status: 502 }
    );
  }
}

module.exports = { download, extractId };