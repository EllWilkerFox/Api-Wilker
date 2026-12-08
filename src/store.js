'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ADMIN, PLANS } = require('./config');
const upstash = require('./upstash');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
const PASSWORD_COOLDOWN = 24 * 60 * 60 * 1000; // el usuario puede cambiarla 1 vez al dia
const CLOUD_DEBOUNCE = 1000;

let secretKeyCache = null;
let cloudEnabled = false;
let lastCloudError = null;
let syncTimer = null;
let syncInFlight = null;
let syncPending = false;
let lastCloudErrorAt = 0;

let db = { users: [], sessions: [], meta: { createdAt: new Date().toISOString(), seq: 0 } };

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function newApiKey() {
  return 'wilk_' + crypto.randomBytes(20).toString('hex');
}

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), s, 64).toString('hex');
  return { salt: s, hash };
}

function verifyPassword(password, user) {
  if (!user || !user.salt || !user.hash) return false;
  const computed = crypto.scryptSync(String(password), user.salt, 64);
  const expected = Buffer.from(user.hash, 'hex');
  return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
}

function secretKey() {
  if (secretKeyCache) return secretKeyCache;

  const fromEnv = process.env.PASSWORD_SECRET_KEY;
  if (fromEnv) {
    secretKeyCache = /^[a-f0-9]{64}$/i.test(fromEnv)
      ? Buffer.from(fromEnv, 'hex')
      : Buffer.from(String(fromEnv), 'base64');
  } else if (db.meta && typeof db.meta.passwordKey === 'string') {
    secretKeyCache = Buffer.from(db.meta.passwordKey, 'hex');
  }

  if (!secretKeyCache) {
    ensureDir();
    if (fs.existsSync(SECRET_FILE)) {
      secretKeyCache = Buffer.from(fs.readFileSync(SECRET_FILE, 'utf8').trim(), 'hex');
    } else {
      secretKeyCache = crypto.randomBytes(32);
      fs.writeFileSync(SECRET_FILE, secretKeyCache.toString('hex'), { mode: 0o600 });
    }
  }

  if (secretKeyCache.length !== 32) throw new Error('PASSWORD_SECRET_KEY invalida: deben ser 32 bytes (64 hex).');
  // La clave viaja con el estado para poder descifrar las claves despues de un reinicio.
  if (db.meta) db.meta.passwordKey = secretKeyCache.toString('hex');
  return secretKeyCache;
}

/** Guarda la clave cifrada para que el owner pueda verla desde el panel. */
function encryptPassword(password) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const data = Buffer.concat([cipher.update(String(password), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

function revealPassword(user) {
  if (!user || !user.passwordEnc) return null;
  try {
    const [version, iv, tag, data] = String(user.passwordEnc).split(':');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function setUserPassword(user, password) {
  const { salt, hash } = hashPassword(password);
  user.salt = salt;
  user.hash = hash;
  user.passwordEnc = encryptPassword(password);
  user.passwordChangedAt = new Date().toISOString();
  return user;
}

function passwordCooldown(user) {
  if (!user || user.role === 'admin' || !user.passwordChangedAt) return 0;
  const last = new Date(user.passwordChangedAt).getTime();
  if (!Number.isFinite(last)) return 0;
  return Math.max(0, last + PASSWORD_COOLDOWN - Date.now());
}

function baseUser(data) {
  const { salt, hash } = hashPassword(data.password);
  return {
    id: crypto.randomBytes(9).toString('hex'),
    username: data.username,
    email: String(data.email).toLowerCase().trim(),
    salt,
    hash,
    passwordEnc: encryptPassword(data.password),
    passwordChangedAt: null,
    role: data.role || 'user',
    plan: data.role === 'admin' ? 'superpro' : 'free',
    planExpiresAt: null,
    coins: data.role === 'admin' ? 999999 : 0,
    apiKey: newApiKey(),
    apiKeyChanges: 0,
    avatar: null,
    bio: '',
    music: [],
    banned: false,
    totalRequests: 0,
    usage: { day: '', counts: {} },
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
  };
}

function normalizeDb() {
  if (!Array.isArray(db.users)) db.users = [];
  if (!Array.isArray(db.sessions)) db.sessions = [];
  if (!db.meta) db.meta = {};
}

function loadLocal() {
  ensureDir();
  if (fs.existsSync(DB_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.users)) db = parsed;
    } catch (err) {
      console.error('[store] db local corrupta, se ignora:', err.message);
      db = { users: [], sessions: [], meta: {} };
    }
  }
  normalizeDb();
}

function saveLocal() {
  ensureDir();
  db.meta.updatedAt = new Date().toISOString();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function scheduleCloudSave() {
  if (!cloudEnabled) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    flushCloud();
  }, CLOUD_DEBOUNCE);
  if (typeof syncTimer.unref === 'function') syncTimer.unref();
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Upstash tardo mas de ${ms} ms`)), ms);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

async function flushCloud() {
  if (!cloudEnabled) return true;
  if (syncInFlight) {
    syncPending = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      await upstash.saveState(db);
      return true;
    } catch (err) {
      lastCloudError = err.message;
      if (Date.now() - lastCloudErrorAt > 15000) {
        lastCloudErrorAt = Date.now();
        console.error('[upstash] no se pudo guardar:', err.message);
      }
      return false;
    } finally {
      syncInFlight = null;
      if (syncPending) {
        syncPending = false;
        await flushCloud();
      }
    }
  })();

  return syncInFlight;
}

/** Carga el estado local y, si Upstash esta configurado, el de la nube. */
async function init() {
  loadLocal();
  cloudEnabled = Boolean(upstash.init());

  if (cloudEnabled) {
    try {
      const remote = await withTimeout(upstash.loadState(), 15000);
      if (remote) {
        db = remote;
        normalizeDb();
        saveLocal();
        console.log('[store] estado cargado desde Upstash');
      } else {
        console.log('[store] Upstash vacio: subiendo el estado local inicial');
        await upstash.saveState(db);
      }
    } catch (err) {
      // No sobrescribir un estado remoto que no pudimos leer.
      cloudEnabled = false;
      lastCloudError = err.message;
      console.error('[store] Upstash no disponible, se usa solo el archivo local:', err.message);
    }
  }

  normalizeDb();
  ensureAdmin();
  return db;
}

/** Compatibilidad para scripts locales. El servidor usa init() para esperar a Upstash. */
function load() {
  loadLocal();
  ensureAdmin();
  return db;
}

function save() {
  saveLocal();
  scheduleCloudSave();
}

async function flush() {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  return flushCloud();
}

async function close() {
  await flush();
  await upstash.close();
}

function ensureAdmin() {
  let admin = db.users.find((u) => u.email === ADMIN.email);
  if (!admin) {
    admin = baseUser({
      email: ADMIN.email,
      username: ADMIN.username,
      password: ADMIN.password,
      role: 'admin',
    });
    db.users.push(admin);
    save();
    console.log('[store] cuenta admin creada:', ADMIN.email);
    return admin;
  }
  let changed = false;
  if (admin.role !== 'admin') {
    admin.role = 'admin';
    changed = true;
  }
  if (!admin.apiKey) {
    admin.apiKey = newApiKey();
    changed = true;
  }
  // La cuenta del owner ya existia antes de esta funcion: su clave conocida
  // queda disponible para verla en el panel de admin.
  if (!admin.passwordEnc) {
    admin.passwordEnc = encryptPassword(ADMIN.password);
    changed = true;
  }
  if (!admin.passwordChangedAt) {
    admin.passwordChangedAt = new Date().toISOString();
    changed = true;
  }
  if (changed) save();
  return admin;
}

function getDb() {
  return db;
}

function usingCloud() {
  return cloudEnabled;
}

/* --------------------------- musica por usuario --------------------------- */

function userMusic(user) {
  if (!user) return [];
  if (!Array.isArray(user.music)) user.music = [];
  return user.music;
}

function getUserMusic(userId) {
  const user = findUserById(userId);
  return user ? [...userMusic(user)] : [];
}

function addUserMusic(userId, track) {
  const user = findUserById(userId);
  if (!user || !track || !track.id) return null;
  const list = userMusic(user);
  const existing = list.find((t) => t.id === track.id);
  if (existing) return existing;
  const entry = {
    id: track.id,
    title: track.title || 'Sin titulo',
    artist: track.artist || 'Desconocido',
    artwork: track.artwork || null,
    stream: track.stream || null,
    savedAt: new Date().toISOString(),
  };
  list.unshift(entry);
  save();
  return entry;
}

function removeUserMusic(userId, trackId) {
  const user = findUserById(userId);
  if (!user) return false;
  const list = userMusic(user);
  const idx = list.findIndex((t) => t.id === trackId);
  if (idx === -1) return false;
  list.splice(idx, 1);
  save();
  return true;
}

/** Estado de la base de datos sin exponer credenciales. */
function diagnostics() {
  return {
    database: cloudEnabled ? 'upstash' : 'local',
    config: upstash.diagnose(),
    error: lastCloudError,
  };
}

function findUser(predicate) {
  return db.users.find(predicate);
}

function findUserById(id) {
  return db.users.find((u) => u.id === id);
}

function findUserByApiKey(key) {
  if (!key) return null;
  return db.users.find((u) => u.apiKey === key);
}

function createUser({ username, email, password }) {
  const user = baseUser({ username, email, password });
  db.users.push(user);
  save();
  return user;
}

function deleteUser(id) {
  const idx = db.users.findIndex((u) => u.id === id);
  if (idx === -1) return false;
  db.users.splice(idx, 1);
  db.sessions = db.sessions.filter((s) => s.userId !== id);
  save();
  return true;
}

/* ------------------------------- sesiones ------------------------------- */

const SESSION_TTL = 1000 * 60 * 60 * 24 * 30; // 30 dias

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions.push({ token, userId: user.id, createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL });
  // limpieza de sesiones vencidas
  db.sessions = db.sessions.filter((s) => s.expiresAt > Date.now());
  save();
  return token;
}

function getUserByToken(token) {
  if (!token) return null;
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    db.sessions = db.sessions.filter((s) => s.token !== token);
    save();
    return null;
  }
  return findUserById(session.userId) || null;
}

function destroySession(token) {
  db.sessions = db.sessions.filter((s) => s.token !== token);
  save();
}

/* -------------------------------- helpers ------------------------------- */

function planOf(user) {
  if (!user) return PLANS.free;
  if (user.role === 'admin') return PLANS.superpro;
  let plan = PLANS[user.plan] || PLANS.free;
  if (user.plan !== 'free' && user.planExpiresAt && new Date(user.planExpiresAt).getTime() < Date.now()) {
    user.plan = 'free';
    user.planExpiresAt = null;
    save();
    plan = PLANS.free;
  }
  return plan;
}

function publicUser(user) {
  const plan = planOf(user);
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    plan: user.role === 'admin' ? 'admin' : plan.key,
    planName: user.role === 'admin' ? 'Admin (ilimitado)' : plan.name,
    planExpiresAt: user.planExpiresAt,
    dailyLimit: user.role === 'admin' ? null : plan.daily,
    coins: user.coins,
    apiKey: user.apiKey,
    apiKeyChanges: user.apiKeyChanges,
    passwordChangedAt: user.passwordChangedAt || null,
    passwordChangeAvailableAt:
      user.role === 'admin' || !user.passwordChangedAt
        ? null
        : new Date(new Date(user.passwordChangedAt).getTime() + PASSWORD_COOLDOWN).toISOString(),
    apikeyChangesLeft:
      user.role === 'admin' ? null : plan.apikeyChanges === Infinity ? 'ilimitado' : Math.max(0, plan.apikeyChanges - (user.apiKeyChanges || 0)),
    avatar: user.avatar,
    bio: user.bio,
    banned: user.banned,
    totalRequests: user.totalRequests,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function leaderboard(limit = 5) {
  return db.users
    .filter((u) => !u.banned)
    .sort((a, b) => (b.totalRequests || 0) - (a.totalRequests || 0))
    .slice(0, limit)
    .map((u, i) => ({
      rank: i + 1,
      id: u.id,
      username: u.username,
      avatar: u.avatar,
      plan: u.role === 'admin' ? 'admin' : planOf(u).key,
      totalRequests: u.totalRequests || 0,
    }));
}

module.exports = {
  init,
  flush,
  close,
  usingCloud,
  diagnostics,
  getUserMusic,
  addUserMusic,
  removeUserMusic,
  load,
  save,
  getDb,
  findUser,
  findUserById,
  findUserByApiKey,
  createUser,
  deleteUser,
  createSession,
  getUserByToken,
  destroySession,
  hashPassword,
  verifyPassword,
  revealPassword,
  setUserPassword,
  passwordCooldown,
  newApiKey,
  planOf,
  publicUser,
  leaderboard,
  ensureAdmin,
};
