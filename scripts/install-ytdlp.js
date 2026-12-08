'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const binDir = path.join(__dirname, '..', 'bin');
const binPath = path.join(binDir, 'yt-dlp');
const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

if (fs.existsSync(binPath)) {
  console.log('[install-ytdlp] yt-dlp ya esta presente en', binPath);
  process.exit(0);
}

fs.mkdirSync(binDir, { recursive: true });

function download(targetUrl, dest, cb) {
  https.get(targetUrl, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      return download(res.headers.location, dest, cb);
    }
    if (res.statusCode !== 200) {
      cb(new Error('HTTP ' + res.statusCode));
      return;
    }
    const file = fs.createWriteStream(dest);
    res.pipe(file);
    file.on('finish', () => file.close(cb));
    file.on('error', cb);
  }).on('error', cb);
}

console.log('[install-ytdlp] Descargando yt-dlp standalone...');
download(url, binPath, (err) => {
  if (err) {
    try { fs.unlinkSync(binPath); } catch {}
    console.error('[install-ytdlp] Error:', err.message);
    process.exit(1);
  }
  try { fs.chmodSync(binPath, 0o755); } catch {}
  console.log('[install-ytdlp] Listo:', binPath);
});