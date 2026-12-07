'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (err) {
  console.warn('[brat] ffmpeg-static no disponible:', err.message);
}

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');

function cleanText(input) {
  return String(input || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

function wrapText(text, maxChars) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxChars) {
      line += ' ' + word;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 12);
}

function assFor(text) {
  const length = text.length;
  const fontSize = length <= 12 ? 138 : length <= 30 ? 108 : length <= 70 ? 86 : length <= 150 ? 66 : 52;
  const maxChars = Math.max(10, Math.floor(880 / (fontSize * 0.47)));
  const lines = wrapText(text, maxChars).join('\\N');

  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1000
PlayResY: 1000
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Brat,Archivo Narrow,${fontSize},&H00000000,&H00000000,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,60,60,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:03.00,Brat,,0,0,0,,${lines}
`;
}

function escapeFilterPath(value) {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg no esta disponible en el servidor.'));
    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('La generacion de brat tardo demasiado.'));
    }, 45000);

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 5000) stderr = stderr.slice(-5000);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const message = stderr.split('\n').filter(Boolean).slice(-2).join(' ') || `ffmpeg salio con codigo ${code}`;
      reject(new Error('No se pudo generar brat: ' + message.slice(0, 220)));
    });
  });
}

async function generate(input, type = 'image') {
  const text = cleanText(input);
  if (!text) throw Object.assign(new Error('Falta el parametro text.'), { status: 400 });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brat-'));
  const assPath = path.join(dir, 'brat.ass');
  const isVideo = type === 'video';
  const outPath = path.join(dir, isVideo ? 'brat.mp4' : 'brat.png');

  try {
    fs.writeFileSync(assPath, assFor(text), 'utf8');
    const subtitles = `subtitles=filename='${escapeFilterPath(assPath)}':fontsdir='${escapeFilterPath(FONT_DIR)}'`;
    const args = isVideo
      ? [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=white:s=1000x1000:d=3:r=30',
          '-vf', `${subtitles},rotate=0.006*sin(2*PI*t):fillcolor=white`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart', '-t', '3', '-y', outPath,
        ]
      : [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=white:s=1000x1000:d=1',
          '-vf', subtitles, '-frames:v', '1', '-y', outPath,
        ];

    await runFfmpeg(args);
    const buffer = fs.readFileSync(outPath);
    return {
      buffer,
      contentType: isVideo ? 'video/mp4' : 'image/png',
      extension: isVideo ? 'mp4' : 'png',
      text,
    };
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* archivo temporal */
    }
  }
}

module.exports = { generate, cleanText };
