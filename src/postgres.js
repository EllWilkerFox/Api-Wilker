'use strict';

/**
 * Persistencia opcional en PostgreSQL (Neon, Supabase, Render Postgres...).
 *
 * Solo necesita DATABASE_URL. Guarda todo el estado de la API como un JSONB
 * en una fila, igual que data/db.json.
 *
 * Variables:
 *   DATABASE_URL   connection string de Postgres
 *   PGSSL=disable  desactiva SSL (para Postgres local o interno sin TLS)
 *   PG_POOL_MAX    conexiones maximas del pool (default 3)
 */

const { Pool } = require('pg');

let pool = null;
let ready = null;
let initialized = false;
let enabled = false;

const STATE_ID = 'state';

function tableName() {
  const name = process.env.PG_STATE_TABLE || 'wilker_state';
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error('PG_STATE_TABLE invalido');
  return name;
}

function isEnabled() {
  return Boolean(process.env.DATABASE_URL);
}

function init() {
  if (initialized) return pool;
  initialized = true;
  enabled = isEnabled();
  if (!enabled) {
    console.log('[postgres] sin DATABASE_URL: se usara data/db.json');
    return null;
  }

  try {
    const connectionString = process.env.DATABASE_URL;
    const local = /localhost|127\.0\.0\.1/i.test(connectionString);
    const max = Math.max(1, Math.min(10, Number(process.env.PG_POOL_MAX) || 3));

    pool = new Pool({
      connectionString,
      max,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 30000,
      ssl: process.env.PGSSL === 'disable' || local ? false : { rejectUnauthorized: false },
    });
    pool.on('error', (err) => console.error('[postgres] conexion inactiva:', err.message));
    console.log('[postgres] conexion configurada');
    return pool;
  } catch (err) {
    enabled = false;
    console.error('[postgres] no se pudo configurar:', err.message);
    return null;
  }
}

async function ensureTable() {
  const db = init();
  if (!db) return null;
  if (!ready) {
    ready = db.query(
      `CREATE TABLE IF NOT EXISTS ${tableName()} (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    );
  }
  await ready;
  return db;
}

async function loadState() {
  const db = await ensureTable();
  if (!db) return null;
  const { rows } = await db.query(`SELECT payload FROM ${tableName()} WHERE id = $1`, [STATE_ID]);
  if (!rows.length) return null;
  const payload = rows[0].payload;
  return typeof payload === 'string' ? JSON.parse(payload) : payload;
}

async function saveState(state) {
  const db = await ensureTable();
  if (!db) return false;
  const payload = JSON.stringify(state);
  await db.query(
    `INSERT INTO ${tableName()} (id, payload, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
    [STATE_ID, payload]
  );
  return true;
}

async function close() {
  if (!pool) return;
  const current = pool;
  pool = null;
  ready = null;
  initialized = false;
  await current.end();
}

module.exports = { init, isEnabled, loadState, saveState, close };
