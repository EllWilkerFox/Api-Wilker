'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ADMIN, PLANS } = require('./config');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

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

function baseUser(data) {
  const { salt, hash } = hashPassword(data.password);
  return {
    id: crypto.randomBytes(9).toString('hex'),
    username: data.username,
    email: String(data.email).toLowerCase().trim(),
    salt,
    hash,
    role: data.role || 'user',
    plan: data.role === 'admin' ? 'superpro' : 'free',
    planExpiresAt: null,
    coins: data.role === 'admin' ? 999999 : 0,
    apiKey: newApiKey(),
    apiKeyChanges: 0,
    avatar: null,
    bio: '',
    banned: false,
    totalRequests: 0,
    usage: { day: '', counts: {} },
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
  };
}

function load() {
  ensureDir();
  if (fs.existsSync(DB_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.users)) db = parsed;
    } catch (err) {
      console.error('[store] db corrupta, se reinicia:', err.message);
      db = { users: [], sessions: [], meta: {} };
    }
  }
  if (!Array.isArray(db.users)) db.users = [];
  if (!Array.isArray(db.sessions)) db.sessions = [];
  if (!db.meta) db.meta = {};
  ensureAdmin();
  return db;
}

function save() {
  ensureDir();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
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
  if (changed) save();
  return admin;
}

function getDb() {
  return db;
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
  newApiKey,
  planOf,
  publicUser,
  leaderboard,
  ensureAdmin,
};
