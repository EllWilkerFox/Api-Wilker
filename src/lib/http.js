'use strict';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function withTimeout(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
}

async function request(url, opts = {}) {
  const { timeout = 20000, headers = {}, ...rest } = opts;
  const t = withTimeout(timeout);
  try {
    const res = await fetch(url, {
      ...rest,
      signal: t.signal,
      headers: {
        'user-agent': DEFAULT_UA,
        'accept-language': 'es-VE,es;q=0.9,en;q=0.8',
        ...headers,
      },
    });
    return res;
  } finally {
    t.clear();
  }
}

async function fetchJson(url, opts = {}) {
  const res = await request(url, opts);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    const hint = /just a moment|cloudflare/i.test(text) ? 'bloqueado por proteccion anti-bot' : 'respuesta no JSON';
    throw new Error(`${hint} (HTTP ${res.status})`);
  }
}

async function fetchText(url, opts = {}) {
  const res = await request(url, opts);
  const text = await res.text();
  if (!res.ok && !text) throw new Error(`HTTP ${res.status}`);
  return text;
}

function absolute(base, url) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  try {
    return new URL(url, base).toString();
  } catch {
    return url;
  }
}

module.exports = { DEFAULT_UA, request, fetchJson, fetchText, absolute };
