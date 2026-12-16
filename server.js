'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const zlib = require('zlib');

const { OWNER, ADMIN, PLANS, COIN_PACKS } = require('./src/config');
const store = require('./src/store');
const quota = require('./src/quota');
const { catalog } = require('./src/catalog');
const auth = require('./src/auth');
const youtube = require('./src/scrapers/youtube');
const tiktok = require('./src/scrapers/tiktok');
const pinterest = require('./src/scrapers/pinterest');
const facebook = require('./src/scrapers/facebook');
const spotify = require('./src/scrapers/spotify');
const music = require('./src/music');
const brat = require('./src/brat');

const app = express();
const PORT = process.env.PORT || 3000;

/* ------------------------ cache de audio en disco ------------------------ */
const CACHE_DIR = path.join(__dirname, 'cache', 'audio');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const CACHE_TTL = 30 * 60 * 1000;
const CACHE_MAX_BYTES = 500 * 1024 * 1024;

function cacheKey(id, format) {
  return `${id}_${format}`;
}

function cachePath(id, format) {
  return path.join(CACHE_DIR, `${cacheKey(id, format)}.${format}`);
}

function cacheInfo(id, format) {
  const file = cachePath(id, format);
  try {
    const st = fs.statSync(file);
    const age = Date.now() - st.mtimeMs;
    if (age > CACHE_TTL) {
      try { fs.unlinkSync(file); } catch {}
      return null;
    }
    return { file, size: st.size };
  } catch {
    return null;
  }
}

function cacheClean() {
  try {
    const files = fs.readdirSync(CACHE_DIR);
    let total = 0;
    const list = files
      .map((name) => {
        try {
          const st = fs.statSync(path.join(CACHE_DIR, name));
          return { name, size: st.size, mtime: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);
    for (const f of list) {
      total += f.size;
      if (total > CACHE_MAX_BYTES) {
        try { fs.unlinkSync(path.join(CACHE_DIR, f.name)); } catch {}
      }
    }
  } catch {}
}

setInterval(cacheClean, 10 * 60 * 1000);

async function descargarYCachear(url, id, format) {
  const file = cachePath(id, format);
  const tmp = file + '.tmp';
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('Archivo vacío');
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  return { file, size: buf.length };
}

/* ------------------------ buffer de logs de la API ------------------------ */
const API_LOGS = [];
const MAX_API_LOGS = 1000;
function pushApiLog(entry) {
  API_LOGS.push(entry);
  if (API_LOGS.length > MAX_API_LOGS) API_LOGS.shift();
}
const PUBLIC_DIR = path.join(__dirname, 'public');
const AVATAR_DIR = path.join(PUBLIC_DIR, 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    const started = Date.now();
    res.on('finish', () => {
      pushApiLog({
        time: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Date.now() - started,
        ip: req.ip,
        user: req.user?.email || null,
      });
    });
  }
  next();
});

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key, authorization, x-session-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
/* css/js del panel comprimidos en memoria: menos bytes al abrir la web */
const PRECOMPRESSED = new Map();
for (const file of ['styles.css', 'app.js']) {
  try {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, file));
    PRECOMPRESSED.set(`/${file}`, {
      raw,
      gz: zlib.gzipSync(raw, { level: 9 }),
      etag: `"${crypto.createHash('sha1').update(raw).digest('base64')}"`,
      type: file.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8',
    });
  } catch (err) {
    console.warn('[assets] no se pudo precomprimir', file, err.message);
  }
}

app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const asset = PRECOMPRESSED.get(req.path);
  if (!asset) return next();
  res.setHeader('Content-Type', asset.type);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('ETag', asset.etag);
  if (req.headers['if-none-match'] === asset.etag) return res.status(304).end();
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(asset.gz);
  }
  res.end(asset.raw);
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

/* ------------------------------- helpers ------------------------------- */

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

function linkBase() {
  return process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, '') : '';
}

function ok(res, result, extra = {}) {
  res.json({ status: true, creator: OWNER.name, ...extra, result });
}

function fail(res, code, error, extra = {}) {
  res.status(code).json({ status: false, creator: OWNER.name, error, ...extra });
}

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function publicEndpoint(endpointId, handler, { counts = true } = {}) {
  return [
    auth.apiAuth,
    asyncRoute(async (req, res) => {
      const result = await handler(req, res);
      let info = null;
      if (counts) {
        info = quota.consume(req.user, endpointId);
      }
      if (res.headersSent) return;
      res.json({
        status: true,
        creator: OWNER.name,
        endpoint: endpointId,
        quota: info,
        result,
      });
    }),
  ];
}

function whatsappLink(text) {
  return `https://wa.me/${OWNER.whatsapp}?text=${encodeURIComponent(text)}`;
}

function sanitizeFileName(name, fallback = 'archivo') {
  return (
    String(name || fallback)
      .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || fallback
  );
}

/* --------------------------------- auth -------------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

app.post(
  '/api/auth/register',
  asyncRoute(async (req, res) => {
    const { username, email, password } = req.body || {};
    if (!username || String(username).trim().length < 3) return fail(res, 400, 'El nombre de usuario debe tener al menos 3 caracteres.');
    if (String(username).trim().length > 24) return fail(res, 400, 'El nombre de usuario no puede pasar de 24 caracteres.');
    if (!EMAIL_RE.test(String(email || ''))) return fail(res, 400, 'Correo electronico invalido.');
    if (!password || String(password).length < 6) return fail(res, 400, 'La contrasena debe tener al menos 6 caracteres.');

    const mail = String(email).toLowerCase().trim();
    if (store.findUser((u) => u.email === mail)) return fail(res, 409, 'Ese correo ya tiene una cuenta. Inicia sesion.');
    if (store.findUser((u) => u.username.toLowerCase() === String(username).trim().toLowerCase()))
      return fail(res, 409, 'Ese nombre de usuario ya esta en uso.');

    const user = store.createUser({ username: String(username).trim(), email: mail, password: String(password) });
    if (mail === ADMIN.email) {
      user.role = 'admin';
      user.plan = 'superpro';
      user.coins = 999999;
      store.save();
    }

    const token = store.createSession(user);
    res.status(201).json({
      status: true,
      creator: OWNER.name,
      message: 'Cuenta creada. Guarda tu API key, no la compartas.',
      token,
      user: store.publicUser(user),
    });
  })
);

app.post(
  '/api/auth/login',
  asyncRoute(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return fail(res, 400, 'Correo y contrasena son obligatorios.');

    const mail = String(email).toLowerCase().trim();
    const user = store.findUser((u) => u.email === mail);
    if (!user || !store.verifyPassword(String(password), user)) return fail(res, 401, 'Correo o contrasena incorrectos.');
    if (user.banned) return fail(res, 403, 'Esta cuenta fue suspendida por el owner.');

    if (mail === ADMIN.email) {
      user.role = 'admin';
      user.plan = 'superpro';
      store.save();
    }

    user.lastLoginAt = new Date().toISOString();
    const token = store.createSession(user);
    res.json({
      status: true,
      creator: OWNER.name,
      message: user.role === 'admin' ? 'Bienvenido owner. Sesion admin iniciada.' : 'Sesion iniciada.',
      token,
      user: store.publicUser(user),
    });
  })
);

app.post('/api/auth/logout', auth.requireSession, (req, res) => {
  store.destroySession(req.token);
  res.json({ status: true, message: 'Sesion cerrada.' });
});

app.get('/api/me', auth.requireSession, (req, res) => {
  res.json({
    status: true,
    creator: OWNER.name,
    user: store.publicUser(req.user),
    usage: quota.usageReport(req.user),
  });
});

app.patch(
  '/api/me',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const { username, bio } = req.body || {};
    if (username !== undefined) {
      const name = String(username).trim();
      if (name.length < 3 || name.length > 24) return fail(res, 400, 'El nombre debe tener entre 3 y 24 caracteres.');
      const exists = store.findUser((u) => u.id !== req.user.id && u.username.toLowerCase() === name.toLowerCase());
      if (exists) return fail(res, 409, 'Ese nombre ya esta en uso.');
      req.user.username = name;
    }
    if (bio !== undefined) req.user.bio = String(bio).slice(0, 160);
    store.save();
    ok(res, store.publicUser(req.user), { message: 'Perfil actualizado.' });
  })
);

app.post(
  '/api/me/password',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword) return fail(res, 400, 'Escribe tu contraseña actual.');
    if (!store.verifyPassword(String(currentPassword), req.user)) return fail(res, 401, 'La contraseña actual no es correcta.');
    if (!newPassword || String(newPassword).length < 6) return fail(res, 400, 'La nueva contraseña debe tener al menos 6 caracteres.');
    if (String(newPassword) === String(currentPassword)) return fail(res, 400, 'La nueva contraseña debe ser diferente a la actual.');

    const wait = store.passwordCooldown(req.user);
    if (wait > 0) {
      const availableAt = new Date(new Date(req.user.passwordChangedAt).getTime() + 24 * 60 * 60 * 1000).toISOString();
      const hours = Math.ceil(wait / 3600000);
      return fail(res, 429, `Solo puedes cambiar tu contraseña 1 vez cada 24 horas. Inténtalo de nuevo en ${hours} hora${hours === 1 ? '' : 's'}.`, {
        retryAfterMs: wait,
        availableAt,
      });
    }

    store.setUserPassword(req.user, String(newPassword));
    store.save();
    ok(res, store.publicUser(req.user), { message: 'Contraseña actualizada. Usa la nueva la próxima vez que inicies sesión.' });
  })
);

app.put(
  '/api/me/avatar',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const { dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string') return fail(res, 400, 'Falta la imagen.');
    const match = dataUrl.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return fail(res, 400, 'Formato invalido. Usa PNG, JPG, WEBP o GIF.');
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) return fail(res, 413, 'La foto es muy grande (maximo 2 MB).');

    const fileName = `${req.user.id}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(AVATAR_DIR, fileName), buffer);
    if (req.user.avatar && req.user.avatar.startsWith('/avatars/')) {
      const old = path.join(AVATAR_DIR, path.basename(req.user.avatar.split('?')[0]));
      if (fs.existsSync(old)) fs.unlinkSync(old);
    }
    req.user.avatar = `/avatars/${fileName}`;
    store.save();
    ok(res, store.publicUser(req.user), { message: 'Foto de perfil actualizada.' });
  })
);

app.post(
  '/api/me/apikey',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const user = req.user;
    const plan = store.planOf(user);
    const allowed = user.role === 'admin' || plan.apikeyChanges === Infinity || (user.apiKeyChanges || 0) < plan.apikeyChanges;

    if (!allowed) {
      return fail(
        res,
        403,
        'Tu plan Free solo permite cambiar la API key 1 vez. Mejora a Premium, Pro o Super Pro para cambiarla las veces que quieras.',
        { quota: quota.usageReport(user) }
      );
    }

    let nextKey = null;
    const custom = String(req.body?.newKey || '').trim();
    if (custom) {
      if (!/^[A-Za-z0-9_-]{12,64}$/.test(custom)) {
        return fail(res, 400, 'La key personalizada debe tener entre 12 y 64 caracteres (letras, numeros, _ y -).');
      }
      nextKey = custom.startsWith('wilk_') ? custom : `wilk_${custom}`;
      if (store.findUser((u) => u.id !== user.id && u.apiKey === nextKey)) {
        return fail(res, 409, 'Esa API key ya esta en uso.');
      }
    } else {
      nextKey = store.newApiKey();
      while (store.findUser((u) => u.id !== user.id && u.apiKey === nextKey)) nextKey = store.newApiKey();
    }

    user.apiKey = nextKey;
    user.apiKeyChanges = (user.apiKeyChanges || 0) + 1;
    store.save();

    ok(res, store.publicUser(user), {
      message: 'API key actualizada. Las keys anteriores dejaron de funcionar.',
      changes: user.apiKeyChanges,
    });
  })
);

app.get('/api/leaderboard', (req, res) => {
  res.json({ status: true, creator: OWNER.name, result: store.leaderboard(5) });
});

/* --------------------------------- shop -------------------------------- */

app.get('/api/shop', (req, res) => {
  res.json({
    status: true,
    creator: OWNER.name,
    result: {
      plans: Object.values(PLANS).map((p) => ({
        key: p.key,
        name: p.name,
        emoji: p.emoji,
        daily: p.daily,
        coins: p.coins,
        days: p.days,
        color: p.color,
        perks: p.perks,
      })),
      coinPacks: COIN_PACKS,
      whatsapp: OWNER.whatsapp,
      channel: OWNER.channel,
    },
  });
});

app.post(
  '/api/shop/coins',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const packId = String(req.body?.packId || '');
    const pack = COIN_PACKS.find((p) => p.id === packId);
    if (!pack) return fail(res, 400, 'Paquete de coins invalido.');

    const text =
      `Hola, soy ${req.user.username} (${req.user.email}) de API Wilker. ` +
      `Quiero comprar ${pack.coins} coins (${pack.tag}) por $${pack.price} USD. ` +
      `Mi ID de usuario es ${req.user.id}.`;

    res.json({
      status: true,
      creator: OWNER.name,
      message: 'Abre WhatsApp para completar la compra de coins.',
      result: {
        pack,
        whatsapp_url: whatsappLink(text),
        text,
      },
    });
  })
);

app.post(
  '/api/shop/plan',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const key = String(req.body?.plan || '').toLowerCase();
    const plan = PLANS[key];
    if (!plan || key === 'free') return fail(res, 400, 'Plan invalido. Usa premium, pro o superpro.');

    if (req.user.role === 'admin') return fail(res, 400, 'La cuenta owner ya tiene acceso ilimitado.');
    if ((req.user.coins || 0) < plan.coins) {
      return fail(res, 402, `Te faltan ${plan.coins - (req.user.coins || 0)} coins para el plan ${plan.name}. Compra coins en la tienda.`, {
        coins: req.user.coins,
        needed: plan.coins,
      });
    }

    req.user.coins -= plan.coins;
    req.user.plan = key;
    const base = req.user.planExpiresAt && new Date(req.user.planExpiresAt) > new Date() ? new Date(req.user.planExpiresAt) : new Date();
    base.setDate(base.getDate() + plan.days);
    req.user.planExpiresAt = base.toISOString();
    store.save();

    ok(res, store.publicUser(req.user), { message: `Plan ${plan.name} activado por ${plan.days} dias.` });
  })
);

/* --------------------------------- admin ------------------------------- */

app.get(
  '/api/admin/stats',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const db = store.getDb();
    const users = db.users;
    const byPlan = users.reduce((acc, u) => {
      const key = u.role === 'admin' ? 'admin' : u.plan || 'free';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    res.json({
      status: true,
      result: {
        totalUsers: users.length,
        banned: users.filter((u) => u.banned).length,
        byPlan,
        totalRequests: users.reduce((sum, u) => sum + (u.totalRequests || 0), 0),
        coinsInCirculation: users.reduce((sum, u) => sum + (u.coins || 0), 0),
      },
    });
  })
);

app.get(
  '/api/admin/users',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const search = String(req.query.q || '').toLowerCase().trim();
    const users = store
      .getDb()
      .users.filter((u) => !search || u.username.toLowerCase().includes(search) || u.email.includes(search))
      .sort((a, b) => (b.totalRequests || 0) - (a.totalRequests || 0))
      .map((u) => ({
        ...store.publicUser(u),
        password: store.revealPassword(u),
        usage: quota.usageReport(u),
      }));
    res.json({ status: true, result: users });
  })
);

app.patch(
  '/api/admin/users/:id',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const user = store.findUserById(req.params.id);
    if (!user) return fail(res, 404, 'Usuario no encontrado.');

    const { username, email, password, plan, coins, role, banned, planExpiresAt, addCoins } = req.body || {};

    if (username !== undefined) {
      const name = String(username).trim();
      if (name.length < 3 || name.length > 24) return fail(res, 400, 'Nombre invalido (3-24 caracteres).');
      user.username = name;
    }
    if (email !== undefined) {
      const mail = String(email).toLowerCase().trim();
      if (!EMAIL_RE.test(mail)) return fail(res, 400, 'Correo invalido.');
      if (store.findUser((u) => u.id !== user.id && u.email === mail)) return fail(res, 409, 'Ese correo ya esta en uso.');
      user.email = mail;
    }
    if (password !== undefined) {
      if (String(password).length < 6) return fail(res, 400, 'La contraseña debe tener al menos 6 caracteres.');
      store.setUserPassword(user, String(password));
    }
    if (plan !== undefined) {
      const key = String(plan).toLowerCase();
      if (!PLANS[key]) return fail(res, 400, 'Plan invalido.');
      user.plan = key;
      user.planExpiresAt = key === 'free' ? null : planExpiresAt || new Date(Date.now() + PLANS[key].days * 86400000).toISOString();
    }
    if (planExpiresAt !== undefined) user.planExpiresAt = planExpiresAt || null;
    if (coins !== undefined && Number.isFinite(Number(coins))) user.coins = Math.max(0, Math.floor(Number(coins)));
    if (addCoins !== undefined && Number.isFinite(Number(addCoins))) {
      user.coins = Math.max(0, (user.coins || 0) + Math.floor(Number(addCoins)));
    }
    if (role !== undefined) {
      user.role = String(role) === 'admin' ? 'admin' : 'user';
      if (user.role === 'admin') {
        user.plan = 'superpro';
        user.coins = Math.max(user.coins || 0, 999999);
      }
    }
    if (banned !== undefined) user.banned = Boolean(banned);

    store.save();
    ok(res, { ...store.publicUser(user), usage: quota.usageReport(user) }, { message: 'Usuario actualizado.' });
  })
);

app.post(
  '/api/admin/users/:id/coins',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const user = store.findUserById(req.params.id);
    if (!user) return fail(res, 404, 'Usuario no encontrado.');
    const amount = Math.floor(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount === 0) return fail(res, 400, 'Indica una cantidad valida (puede ser negativa para restar).');
    user.coins = Math.max(0, (user.coins || 0) + amount);
    store.save();
    ok(res, store.publicUser(user), { message: `${amount > 0 ? '+' : ''}${amount} coins aplicados.` });
  })
);

app.delete(
  '/api/admin/users/:id',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const user = store.findUserById(req.params.id);
    if (!user) return fail(res, 404, 'Usuario no encontrado.');
    if (user.email === ADMIN.email) return fail(res, 400, 'No se puede eliminar la cuenta del owner.');
    if (req.user.id === user.id) return fail(res, 400, 'No puedes eliminar tu propia cuenta.');
    store.deleteUser(user.id);
    ok(res, { deleted: user.id }, { message: 'Cuenta eliminada.' });
  })
);

/* --------------------------- logs de la API (admin) ----------------------- */

app.get(
  '/api/admin/logs',
  auth.requireAdmin,
  asyncRoute(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), MAX_API_LOGS);
    if (req.query.clear === '1') {
      API_LOGS.length = 0;
      return ok(res, { cleared: true, total: 0, logs: [] }, { message: 'Logs limpiados.' });
    }
    const logs = API_LOGS.slice(-limit).reverse();
    ok(res, { total: API_LOGS.length, logs });
  })
);

/* --------------------------- musica por usuario --------------------------- */

app.get(
  '/api/music/library',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    ok(res, { tracks: store.getUserMusic(req.user.id) });
  })
);

app.post(
  '/api/music/download',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const { q, track } = req.body || {};
    let chosen = track;
    if (!chosen && q) {
      const results = await music.search(String(q), 5);
      if (!results || !results.length) throw Object.assign(new Error('No se encontraron canciones con ese nombre.'), { status: 404 });
      chosen = results[0];
    }
    if (!chosen || !chosen.id) throw Object.assign(new Error('Falta la cancion a guardar.'), { status: 400 });
    const saved = store.addUserMusic(req.user.id, chosen);
    if (!saved) throw Object.assign(new Error('No se pudo guardar la cancion.'), { status: 500 });
    ok(res, { track: saved, message: 'Cancion guardada en tus descargas.' });
  })
);

app.delete(
  '/api/music/library/:id',
  auth.requireSession,
  asyncRoute(async (req, res) => {
    const removed = store.removeUserMusic(req.user.id, req.params.id);
    if (!removed) return fail(res, 404, 'Esa cancion no esta en tus descargas.');
    ok(res, { deleted: req.params.id, message: 'Cancion eliminada de tus descargas.' });
  })
);

/* ------------------------------ catalog/docs --------------------------- */

app.get('/api/catalog', (req, res) => {
  res.json({ status: true, ...catalog(), baseUrl: baseUrl(req) });
});

app.get('/api/health', (req, res) => {
  let cacheFiles = 0;
  let cacheBytes = 0;
  try {
    const files = fs.readdirSync(CACHE_DIR);
    cacheFiles = files.length;
    for (const f of files) {
      try {
        cacheBytes += fs.statSync(path.join(CACHE_DIR, f)).size;
      } catch {}
    }
  } catch {}

  res.json({
    status: true,
    creator: OWNER.name,
    result: {
      message: 'API Wilker online',
      uptime: Math.round(process.uptime()),
      node: process.version,
      users: store.getDb().users.length,
      database: store.usingCloud() ? 'upstash' : 'local',
      databaseConfig: store.diagnostics().config,
      databaseError: store.diagnostics().error,
      ffmpeg: Boolean(youtube.ffmpegPath),
      cacheAudio: {
        files: cacheFiles,
        mb: Number((cacheBytes / 1024 / 1024).toFixed(2)),
        ttlMin: CACHE_TTL / 60000,
      },
      time: new Date().toISOString(),
    },
  });
});

app.get('/api/playground', (req, res) => {
  res.json({ status: true, message: 'Usa los endpoints del catalogo con tu API key.' });
});

/* ------------------------------ descargas ------------------------------ */

app.get(
  '/api/download/ytmp3',
  ...publicEndpoint('ytmp3', async (req) => {
    const t0 = Date.now();
    const url = req.query.url || req.query.q || req.query.id;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de YouTube).'), { status: 400 });
    const videoId = youtube.extractId(url);
    if (!videoId) throw Object.assign(new Error('URL de YouTube invalida.'), { status: 400 });

    const cached = cacheInfo(videoId, 'mp3');
    if (cached) {
      return {
        title: null,
        videoId,
        cached: true,
        elapsedMs: Date.now() - t0,
        format: 'mp3',
        download_url: `${baseUrl(req)}/api/download/ytmp3/file?id=${videoId}&apikey=${encodeURIComponent(req.user.apiKey)}`, 
        fileName: `${videoId}.mp3`,
        _externalNote: 'Desde cache del servidor',
      };
    }

    const info = await youtube.ytmp3(url);

    let downloadUrl = `${baseUrl(req)}/api/download/ytmp3/file?id=${info.videoId}&apikey=${encodeURIComponent(req.user.apiKey)}`;
    let sourceLabel = info.source;

    if (info._externalNote && info.downloadUrl && !info.cached) {
      downloadUrl = info.downloadUrl;
      sourceLabel = 'external-service';
    }

    return {
      title: info.title,
      videoId: info.videoId,
      thumbnail: info.thumbnail,
      duration: info.duration,
      uploader: info.uploader,
      format: 'mp3',
      bitrate: info.bitrate,
      source: sourceLabel,
      cached: info.cached || false,
      elapsedMs: Date.now() - t0,
      download_url: downloadUrl,
      fileName: info.fileName,
      _externalNote: info._externalNote,
    };
  })
);

app.get(
  '/api/download/youtube/info',
  ...publicEndpoint(
    'ytinfo',
    async (req) => {
      const url = req.query.url || req.query.q || req.query.id;
      if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de YouTube).'), { status: 400 });
      if (!youtube.extractId(url)) throw Object.assign(new Error('URL de YouTube invalida.'), { status: 400 });
      const data = await youtube.info(url);
      const key = encodeURIComponent(req.user.apiKey);
      const base = baseUrl(req);
      const target = encodeURIComponent(data.videoId);

      return {
        title: data.title,
        videoId: data.videoId,
        thumbnail: data.thumbnail,
        duration: data.duration,
        durationLabel: data.durationLabel,
        uploader: data.uploader,
        source: data.source,
        formats: [
          ...data.audio.map((f) => ({
            type: 'audio',
            format: 'mp3',
            quality: f.bitrate,
            ext: f.ext,
            label: f.label,
            download_url: `${base}/api/download/ytmp3?url=${target}&apikey=${key}`,
          })),
          ...data.video.map((f) => ({
            type: 'video',
            format: 'mp4',
            quality: f.quality,
            height: f.height,
            ext: f.ext,
            label: f.label,
            download_url: `${base}/api/download/ytmp4?url=${target}&quality=${f.height}&apikey=${key}`,
          })),
        ],
      };
    },
    { counts: false }
  )
);

app.get(
  '/api/download/ytmp4',
  ...publicEndpoint('ytmp4', async (req) => {
    const url = req.query.url || req.query.q || req.query.id;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de YouTube).'), { status: 400 });
    if (!youtube.extractId(url)) throw Object.assign(new Error('URL de YouTube invalida.'), { status: 400 });
    const quality = req.query.quality ? String(req.query.quality).replace(/p$/i, '') : undefined;
    const info = await youtube.ytmp4(url, quality);
    let downloadUrl = `${baseUrl(req)}/api/download/ytmp4/file?id=${info.videoId}&quality=${encodeURIComponent(info.quality || '720p')}&apikey=${encodeURIComponent(req.user.apiKey)}`;
    let sourceLabel = info.source;

    if (info._externalNote && info.downloadUrl) {
      downloadUrl = info.downloadUrl;
      sourceLabel = 'external-service';
    }

    return {
      title: info.title,
      videoId: info.videoId,
      thumbnail: info.thumbnail,
      duration: info.duration,
      uploader: info.uploader,
      format: 'mp4',
      quality: info.quality || '720p',
      source: sourceLabel,
      download_url: downloadUrl,
      fileName: info.fileName,
      _externalNote: info._externalNote,
    };
  })
);

async function streamYoutubeFile(req, res, format) {
  const id = String(req.query.id || req.query.url || '');
  if (!id) return fail(res, 400, 'Falta el id del video.');

  const isAudio = format === 'mp3';
  const quality = req.query.quality ? String(req.query.quality).replace(/p$/i, '') : undefined;

  /* --- cache hit --- */
  const cached = cacheInfo(id, format);
  if (cached) {
    const fileName = sanitizeFileName(
      `${id}.${format}`,
      `archivo.${format}`
    );
    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', cached.size);
    res.setHeader('X-Cache', 'HIT');
    return fs.createReadStream(cached.file).pipe(res);
  }

  res.setHeader('X-Cache', 'MISS');

  /* --- cache miss: obtener URL + descargar + cachear --- */
  let info;
  try {
    info = isAudio ? await youtube.ytmp3(id) : await youtube.ytmp4(id, quality);
  } catch (err) {
    const what = isAudio ? 'el audio' : 'el video';
    return fail(res, 502, `No se pudo obtener ${what}: ` + String(err.message).slice(0, 180));
  }
  if (!info || !info.downloadUrl) {
    return fail(res, 502, 'No se obtuvo URL de descarga.');
  }
  const fileName = sanitizeFileName(info.fileName || `${info.title}.${format}`, `video.${format}`);

  try {
    const { fetch } = require('undici');
    const resF = await fetch(info.downloadUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!resF.ok) {
      return fail(res, 502, 'La descarga externa fallo (HTTP ' + resF.status + ').');
    }
    const contentType = resF.headers.get('content-type') || (isAudio ? 'audio/mpeg' : 'video/mp4');
    const contentLength = resF.headers.get('content-length');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    if (contentLength) res.setHeader('Content-Length', contentLength);

    /* Si es audio, guardar en disco (para próximas veces) */
    if (isAudio) {
      const chunks = [];
      for await (const chunk of Readable.fromWeb(resF.body)) {
        chunks.push(chunk);
        res.write(chunk);
      }
      res.end();
      try {
        const buf = Buffer.concat(chunks);
        if (buf.length > 1000) {
          const file = cachePath(id, 'mp3');
          fs.writeFileSync(file + '.tmp', buf);
          fs.renameSync(file + '.tmp', file);
        }
      } catch {}
      return;
    }

    Readable.fromWeb(resF.body).pipe(res);
  } catch (err) {
    if (!res.headersSent) fail(res, 502, 'Fallo la descarga: ' + String(err.message).slice(0, 180));
    else res.end();
  }
}

app.get(
  '/api/download/ytmp3/file',
  auth.apiAuth,
  asyncRoute((req, res) => streamYoutubeFile(req, res, 'mp3'))
);

app.get(
  '/api/download/ytmp4/file',
  auth.apiAuth,
  asyncRoute((req, res) => streamYoutubeFile(req, res, 'mp4'))
);

app.get(
  '/api/search/youtube',
  asyncRoute(async (req, res) => {
    const q = req.query.q || req.query.query || req.query.keywords;
    if (!q) return fail(res, 400, 'Falta el parametro q.');
    const tracks = await youtube.search(q, req.query.limit);
    ok(res, { query: q, count: tracks.length, videos: tracks });
  })
);

app.get(
  '/api/download/tiktok',
  ...publicEndpoint('tiktok', async (req) => {
    const url = req.query.url || req.query.q;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de TikTok).'), { status: 400 });
    return tiktok.download(url);
  })
);

app.get(
  '/api/download/facebook',
  ...publicEndpoint('facebook', async (req) => {
    const url = req.query.url || req.query.q;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de Facebook).'), { status: 400 });
    return facebook.download(url);
  })
);

app.get(
  '/api/search/tiktok',
  ...publicEndpoint('tiktoksearch', async (req) => {
    const q = req.query.q || req.query.query || req.query.keywords;
    if (!q) throw Object.assign(new Error('Falta el parametro q.'), { status: 400 });
    const videos = await tiktok.search(q, req.query.count);
    return { query: q, count: videos.length, videos };
  })
);

app.get(
  '/api/download/pinterest',
  ...publicEndpoint('pinterest', async (req) => {
    const url = req.query.url || req.query.q;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace del pin).'), { status: 400 });
    return pinterest.download(url);
  })
);

app.get(
  '/api/search/pinterest',
  ...publicEndpoint('pinterestsearch', async (req) => {
    const q = req.query.q || req.query.query;
    if (!q) throw Object.assign(new Error('Falta el parametro q.'), { status: 400 });
    const pins = await pinterest.search(q, req.query.count);
    return { query: q, count: pins.length, pins };
  })
);

app.get(
  '/api/download/spotify',
  ...publicEndpoint('spotify', async (req) => {
    const url = req.query.url || req.query.q || req.query.id;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de Spotify).'), { status: 400 });
    return spotify.download(url);
  })
);

app.get(
  '/api/download/spotify/playlist',
  ...publicEndpoint('spotifyplaylist', async (req) => {
    const url = req.query.url || req.query.q || req.query.id;
    if (!url) throw Object.assign(new Error('Falta el parametro url (enlace de playlist de Spotify).'), { status: 400 });
    return spotify.playlist(url);
  })
);

app.get(
  '/api/search/spotify',
  ...publicEndpoint('spotifysearch', async (req) => {
    const q = req.query.q || req.query.query;
    if (!q) throw Object.assign(new Error('Falta el parametro q.'), { status: 400 });
    const tracks = await spotify.search(q, req.query.count);
    return { query: q, count: tracks.length, tracks };
  })
);

/* ---------------------------------- brat ------------------------------- */

app.get(
  '/api/brat',
  auth.apiAuth,
  asyncRoute(async (req, res) => {
    const text = req.query.text || req.query.q;
    const file = await brat.generate(text, 'image');
    const info = quota.consume(req.user, 'brat');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `inline; filename="brat.${file.extension}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (info && info.remaining !== null) res.setHeader('X-Quota-Remaining', String(info.remaining));
    res.send(file.buffer);
  })
);

app.get(
  '/api/bratvideo',
  auth.apiAuth,
  asyncRoute(async (req, res) => {
    const text = req.query.text || req.query.q;
    const file = await brat.generate(text, 'video');
    const info = quota.consume(req.user, 'bratvideo');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `inline; filename="bratvideo.${file.extension}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (info && info.remaining !== null) res.setHeader('X-Quota-Remaining', String(info.remaining));
    res.send(file.buffer);
  })
);

/* --------------------------------- musica ------------------------------ */

app.get(
  '/api/music/trending',
  asyncRoute(async (req, res) => {
    const data = await music.trending(req.query.genre || 'Reggaeton', Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 60));
    ok(res, { genre: data.genre, tracks: data.tracks });
  })
);

app.get(
  '/api/music/search',
  asyncRoute(async (req, res) => {
    const q = req.query.q || req.query.query;
    if (!q) return fail(res, 400, 'Falta el parametro q.');
    const tracks = await music.search(q, Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50));
    ok(res, { query: q, count: tracks.length, tracks });
  })
);

app.get(
  '/api/music/playlist',
  asyncRoute(async (req, res) => {
    const tracks = await music.playlist();
    ok(res, { count: tracks.length, tracks });
  })
);

app.get(
  '/api/music/stream/:id',
  asyncRoute(async (req, res) => {
    const upstream = await fetch(music.streamUrl(req.params.id), {
      headers: req.headers.range ? { range: req.headers.range, 'user-agent': 'Mozilla/5.0' } : { 'user-agent': 'Mozilla/5.0' },
      redirect: 'follow',
    });

    if (!upstream.ok && upstream.status !== 206) return fail(res, 502, 'No se pudo abrir el audio.');

    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
    res.setHeader('Accept-Ranges', 'bytes');
    const len = upstream.headers.get('content-length');
    if (len) res.setHeader('Content-Length', len);
    const range = upstream.headers.get('content-range');
    if (range) res.setHeader('Content-Range', range);

    if (req.query.download) {
      const name = sanitizeFileName(req.query.name, 'cancion') + '.mp3';
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    }

    Readable.fromWeb(upstream.body).pipe(res);
  })
);

/* ------------------------------ SPA / errores -------------------------- */

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((req, res) => {
  fail(res, 404, 'Ruta no encontrada. Revisa /api/catalog para ver todos los endpoints.');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const external = /^\/api\/(download|search)/.test(req.path);
  const status = err.status || (external ? 502 : 500);
  if (status >= 500) console.error('[error]', req.method, req.originalUrl, '-', err.message);
  res.status(status).json({
    status: false,
    creator: OWNER.name,
    error: err.message || 'Error interno del servidor.',
    ...(err.quota ? { quota: err.quota } : {}),
  });
});

async function start() {
  await store.init();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  API WILKER v1.0.0  ->  http://localhost:${PORT}`);
    console.log(`  Owner: ${OWNER.name} | Admin: ${ADMIN.email}`);
    console.log(`  Almacenamiento: ${store.usingCloud() ? 'Upstash + cache local' : 'solo data/db.json'}`);
    if (!store.usingCloud()) {
      const diag = store.diagnostics();
      console.log(`  Upstash: url=${diag.config.url} (${diag.config.urlScheme}) token=${diag.config.token}`);
      if (diag.error) console.log(`  Upstash motivo: ${diag.error}`);
    }
    console.log(`  ffmpeg: ${youtube.ffmpegPath ? 'ok' : 'no disponible'}`);
    console.log(`  cache audio: ${CACHE_DIR}\n`);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal}: guardando estado...`);
    try {
      await store.close();
    } catch (err) {
      console.error('[server] error al guardar:', err.message);
    }
    const force = setTimeout(() => process.exit(0), 5000);
    if (typeof force.unref === 'function') force.unref();
    server.close(() => process.exit(0));
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('[server] no se pudo iniciar:', err);
  process.exit(1);
});

module.exports = app;