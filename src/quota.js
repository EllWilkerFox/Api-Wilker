'use strict';

const store = require('./store');
const { PLANS } = require('./config');

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10); // reinicio diario a las 00:00 UTC
}

function nextResetAt() {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  return next.toISOString();
}

function isUnlimited(user) {
  return user && user.role === 'admin';
}

function dailyLimit(user) {
  if (isUnlimited(user)) return Infinity;
  return (store.planOf(user) || PLANS.free).daily;
}

function refreshUsage(user) {
  if (!user.usage) user.usage = { day: '', counts: {} };
  const today = dayKey();
  if (user.usage.day !== today) {
    user.usage = { day: today, counts: {} };
  }
  if (!user.usage.counts) user.usage.counts = {};
  return user.usage;
}

function used(user, endpoint) {
  const usage = refreshUsage(user);
  return usage.counts[endpoint] || 0;
}

function summary(user, endpoint) {
  const limit = dailyLimit(user);
  const count = used(user, endpoint);
  return {
    endpoint,
    used: count,
    limit: limit === Infinity ? null : limit,
    remaining: limit === Infinity ? null : Math.max(0, limit - count),
    unlimited: limit === Infinity,
    resetsAt: nextResetAt(),
  };
}

/**
 * Descuenta 1 solicitud del endpoint. Lanza un error 429 si se agoto el plan.
 * Devuelve el resumen de cuota para incluirlo en la respuesta.
 */
function consume(user, endpoint) {
  const limit = dailyLimit(user);
  const usage = refreshUsage(user);

  if (limit !== Infinity) {
    const count = usage.counts[endpoint] || 0;
    if (count >= limit) {
      const err = new Error(
        `Limite diario alcanzado para "${endpoint}" (${limit} solicitudes). Reinicia a las 00:00 UTC o mejora tu plan.`
      );
      err.status = 429;
      err.quota = summary(user, endpoint);
      throw err;
    }
  }

  usage.counts[endpoint] = (usage.counts[endpoint] || 0) + 1;
  user.totalRequests = (user.totalRequests || 0) + 1;
  store.save();
  return summary(user, endpoint);
}

function usageReport(user) {
  const usage = refreshUsage(user);
  const limit = dailyLimit(user);
  return {
    day: usage.day,
    resetsAt: nextResetAt(),
    unlimited: limit === Infinity,
    limit: limit === Infinity ? null : limit,
    endpoints: Object.entries(usage.counts).map(([endpoint, count]) => ({
      endpoint,
      used: count,
      limit: limit === Infinity ? null : limit,
      remaining: limit === Infinity ? null : Math.max(0, limit - count),
    })),
  };
}

module.exports = { dayKey, nextResetAt, isUnlimited, dailyLimit, used, summary, consume, usageReport, refreshUsage };
