'use strict';

const store = require('./store');

function extractSessionToken(req) {
  const header = req.get('authorization') || '';
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '').trim();
  return req.get('x-session-token') || req.query.token || null;
}

function extractApiKey(req) {
  return (
    req.query.apikey ||
    req.query.key ||
    req.query.api_key ||
    req.get('x-api-key') ||
    req.get('apikey') ||
    (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() ||
    null
  );
}

/** Sesion de panel (para /api/me, /api/admin...). */
function requireSession(req, res, next) {
  const token = extractSessionToken(req);
  const user = store.getUserByToken(token);
  if (!user) return res.status(401).json({ status: false, error: 'Sesion invalida o vencida. Inicia sesion de nuevo.' });
  if (user.banned) return res.status(403).json({ status: false, error: 'Esta cuenta fue suspendida por el owner.' });
  req.user = user;
  req.token = token;
  next();
}

function requireAdmin(req, res, next) {
  requireSession(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ status: false, error: 'Solo el owner (admin) puede usar esta ruta.' });
    }
    next();
  });
}

/**
 * Autenticacion para los endpoints publicos de la API.
 * Acepta ?apikey=, header x-api-key o el token de sesion del panel.
 */
function apiAuth(req, res, next) {
  const key = extractApiKey(req);
  let user = store.findUserByApiKey(key);

  if (!user) {
    const sessionUser = store.getUserByToken(key);
    if (sessionUser) user = sessionUser;
  }

  if (!user) {
    return res.status(401).json({
      status: false,
      creator: 'DvWilkerOFC',
      error: 'API key invalida. Crea una cuenta gratis en el panel y usa tu key.',
      docs: '/api/catalog',
    });
  }

  if (user.banned) {
    return res.status(403).json({ status: false, creator: 'DvWilkerOFC', error: 'Cuenta suspendida por el owner.' });
  }

  req.user = user;
  req.apiKey = user.apiKey;
  next();
}

module.exports = { requireSession, requireAdmin, apiAuth, extractSessionToken, extractApiKey };
