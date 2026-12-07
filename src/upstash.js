'use strict';

/**
 * Persistencia opcional en Upstash Redis (plan gratis).
 *
 * Solo necesita dos variables del panel de Upstash:
 *   UPSTASH_REDIS_REST_URL
 *   UPSTASH_REDIS_REST_TOKEN
 *
 * Guarda todo el estado de la API como un JSON en una sola clave.
 */

let initialized = false;

function config() {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return {
    url,
    token,
    key: process.env.UPSTASH_STATE_KEY || 'api-wilker:state',
  };
}

function isEnabled() {
  return Boolean(config());
}

/** Solo dice si las variables estan y como se ven: nunca devuelve su valor. */
function diagnose() {
  const rawUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const rawToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  let scheme = null;
  try {
    scheme = new URL(rawUrl).protocol.replace(':', '');
  } catch {
    scheme = null;
  }
  const quoted = (v) => /^['"]|['"]$/.test(v);
  return {
    url: rawUrl ? 'ok' : 'falta',
    token: rawToken ? 'ok' : 'falta',
    urlScheme: scheme || (rawUrl ? 'invalida' : 'falta'),
    urlWithQuotes: quoted(rawUrl),
    tokenWithQuotes: quoted(rawToken),
  };
}

function init() {
  if (initialized) return config();
  initialized = true;
  const current = config();
  if (!current) {
    console.log('[upstash] sin configurar: se usara data/db.json');
    return null;
  }
  console.log('[upstash] conexion configurada');
  return current;
}

async function command(args) {
  const current = config();
  if (!current) throw new Error('Upstash no esta configurado');

  const res = await fetch(current.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${current.token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Upstash respondio ${res.status}: ${text.slice(0, 160)}`);
  }
  if (!res.ok || data.error) {
    const message = data.error || text.slice(0, 160);
    if (/NOPERM|read.?only|permission/i.test(message)) {
      throw new Error('El token de Upstash es de solo lectura; usa el token normal con permisos de escritura.');
    }
    throw new Error(`Upstash respondio ${res.status}: ${message}`);
  }
  return data.result;
}

async function loadState() {
  const current = config();
  if (!current) return null;
  const raw = await command(['GET', current.key]);
  if (raw === null || raw === undefined) return null;
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || !Array.isArray(parsed.users)) throw new Error('estado guardado invalido');
  return parsed;
}

async function saveState(state) {
  const current = config();
  if (!current) return false;
  const payload = JSON.stringify(state);
  await command(['SET', current.key, payload]);
  return true;
}

async function close() {}

module.exports = { init, isEnabled, diagnose, loadState, saveState, close };
