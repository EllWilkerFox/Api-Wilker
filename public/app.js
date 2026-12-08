/* ============================ API WILKER · front ============================ */
'use strict';

const state = {
  token: localStorage.getItem('wilk_token') || null,
  user: null,
  usage: null,
  catalog: null,
  view: 'dashboard',
  filter: 'all',
  shop: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function toast(message, type = 'ok') {
  const node = $('#toast');
  node.textContent = message;
  node.className = `toast show ${type === 'error' ? 'error' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (node.className = 'toast'), 3600);
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* respuesta vacia */
  }
  if (res.status === 401 && state.token) {
    logoutLocal();
    throw new Error(data.error || 'Sesion vencida, inicia sesion de nuevo.');
  }
  if (!res.ok || data.status === false) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

async function copyText(text, label = 'Copiado') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    toast(label);
  }
}

function avatarOf(user) {
  if (user?.avatar) return user.avatar;
  const letter = (user?.username || 'W').slice(0, 1).toUpperCase();
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00ffa3"/><stop offset="1" stop-color="#00b3ff"/></linearGradient></defs><rect width="96" height="96" fill="#071820"/><text x="50%" y="58%" font-family="Outfit,Arial" font-size="44" font-weight="800" fill="url(#g)" text-anchor="middle">${letter}</text></svg>`
  )}`;
}

function fmtNumber(n) {
  return Number(n || 0).toLocaleString('es-VE');
}

function planBadge(plan) {
  const label = { free: 'Free', premium: 'Premium', pro: 'Pro', superpro: 'Super Pro', admin: 'Owner' }[plan] || plan;
  return `<span class="badge ${plan}">${esc(label)}</span>`;
}

function changesLabel(user) {
  if (!user) return '0';
  if (user.role === 'admin') return 'Ilimitado';
  if (['premium', 'pro', 'superpro'].includes(user.plan)) return 'Ilimitado';
  return String(user.apikeyChangesLeft ?? 0);
}

function timeLeft(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return null;
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
}

/* ================================ AUTH ================================ */

function showAuth() {
  $('#auth-screen').classList.remove('hidden');
  $('#app-screen').classList.add('hidden');
  document.body.classList.add('auth-mode');
}

function showApp() {
  $('#auth-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');
  document.body.classList.remove('auth-mode');
}

function logoutLocal() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('wilk_token');
  showAuth();
}

function afterLogin(payload) {
  state.token = payload.token;
  state.user = payload.user;
  localStorage.setItem('wilk_token', payload.token);
  applyUser();
  showApp();
  loadMe();
  loadCatalog();
  go('dashboard');
}

function applyUser() {
  const user = state.user;
  if (!user) return;
  $('#chip-name').textContent = user.username;
  $('#chip-plan').textContent = user.planName || user.plan;
  $('#chip-avatar').src = avatarOf(user);
  $$('.admin-only').forEach((node) => node.classList.toggle('hidden', user.role !== 'admin'));
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: { email: form.get('email'), password: form.get('password') },
    });
    toast(data.message || 'Bienvenido');
    afterLogin(data);
    event.target.reset();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: { username: form.get('username'), email: form.get('email'), password: form.get('password') },
    });
    toast('Cuenta creada. Esa es tu API key.');
    afterLogin(data);
    event.target.reset();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$$('.auth-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    $$('.auth-tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('#login-form').classList.toggle('hidden', tab.dataset.authTab !== 'login');
    $('#register-form').classList.toggle('hidden', tab.dataset.authTab !== 'register');
  });
});

$('#logout-btn').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    /* ignoramos */
  }
  logoutLocal();
  toast('Sesion cerrada');
});

/* ================================ NAV ================================= */

function go(view) {
  state.view = view;
  $$('.nav-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

$$('.nav-btn').forEach((btn) => btn.addEventListener('click', () => go(btn.dataset.view)));

function render() {
  const view = $('#view');
  if (!state.user) return;
  if (state.view === 'dashboard') view.innerHTML = renderDashboard();
  else if (state.view === 'endpoints') view.innerHTML = renderEndpoints();
  else if (state.view === 'shop') view.innerHTML = renderShop();
  else if (state.view === 'ranking') view.innerHTML = renderRanking();
  else if (state.view === 'profile') view.innerHTML = renderProfile();
  else if (state.view === 'admin') view.innerHTML = renderAdmin();
  bindView();
}

async function loadMe() {
  try {
    const data = await api('/api/me');
    state.user = data.user;
    state.usage = data.usage;
    applyUser();
    if (state.view === 'dashboard' || state.view === 'profile' || state.view === 'admin') render();
  } catch (err) {
    console.warn(err.message);
  }
}

async function loadCatalog() {
  if (state.catalog) return;
  try {
    const data = await api('/api/catalog');
    state.catalog = data;
    if (state.view === 'endpoints' || state.view === 'dashboard') render();
  } catch (err) {
    console.warn(err.message);
  }
}

async function loadShop() {
  if (state.shop) return;
  try {
    const data = await api('/api/shop');
    state.shop = data.result;
    if (state.view === 'shop') render();
  } catch (err) {
    console.warn(err.message);
    const view = $('#view');
    if (state.view === 'shop') {
      view.innerHTML = `<div class="card"><p>No se pudo cargar la tienda: ${esc(err.message)}</p>
        <button class="btn btn-primary btn-sm" style="margin-top:12px" data-act="reload-shop">Reintentar</button></div>`;
    }
  }
}

async function loadLeaderboard() {
  try {
    const data = await api('/api/leaderboard');
    const node = $('#leaderboard-mini');
    if (node) node.innerHTML = leaderboardMarkup(data.result);
  } catch {
    /* silencioso */
  }
}

/* ============================== DASHBOARD ============================= */

function usageList() {
  const endpoints = (state.catalog?.endpoints || []).filter((ep) => ep.quota);
  const counts = new Map((state.usage?.endpoints || []).map((e) => [e.endpoint, e]));
  const unlimitedUser = state.user?.dailyLimit === null || state.usage?.unlimited === true;
  return endpoints.map((ep) => {
    const info = counts.get(ep.id);
    return {
      name: ep.name,
      used: info?.used || 0,
      limit: info?.limit ?? state.user?.dailyLimit ?? 100,
      unlimited: unlimitedUser || info?.limit === null,
    };
  });
}

function renderDashboard() {
  const user = state.user;
  const plan = state.shop?.plans?.find((p) => p.key === user.plan);
  const rows = usageList();
  const quotaRows = rows
    .map((row) => {
      if (row.unlimited) {
        return `<div class="quota-row"><span class="q-name">${esc(row.name)}</span>
          <div class="quota-bar"><span style="width:100%"></span></div>
          <span class="quota-num">∞</span></div>`;
      }
      const pct = Math.min(100, Math.round((row.used / (row.limit || 1)) * 100));
      const cls = pct >= 90 ? 'danger' : pct >= 65 ? 'warn' : '';
      return `<div class="quota-row"><span class="q-name">${esc(row.name)}</span>
        <div class="quota-bar"><span class="${cls}" style="width:${pct}%"></span></div>
        <span class="quota-num">${row.used}/${row.limit}</span></div>`;
    })
    .join('');

  return `
  <div class="section-title">Hola, ${esc(user.username)} 👋 <small>${esc(user.planName || 'Free')}${
    user.planExpiresAt ? ' · vence en ' + timeLeft(user.planExpiresAt) : ''
  }</small></div>

  <div class="grid grid-4" style="margin-bottom:18px">
    <div class="stat">
      <div class="stat-label">Plan actual</div>
      <div class="stat-value green">${esc(user.planName?.split(' ')[0] || 'Free')}</div>
      <div class="stat-sub">${plan ? plan.daily + ' req/día por endpoint' : user.dailyLimit ? user.dailyLimit + ' req/día por endpoint' : 'ilimitado'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Solicitudes totales</div>
      <div class="stat-value blue">${fmtNumber(user.totalRequests)}</div>
      <div class="stat-sub">desde el registro</div>
    </div>
    <div class="stat">
      <div class="stat-label">Coins</div>
      <div class="stat-value" style="color:#ffd166">${fmtNumber(user.coins)}</div>
      <div class="stat-sub">para comprar planes</div>
    </div>
    <div class="stat">
      <div class="stat-label">Reinicio de cuota</div>
      <div class="stat-value" style="font-size:18px">${state.usage?.resetsAt ? new Date(state.usage.resetsAt).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : '00:00'}</div>
      <div class="stat-sub">todos los días (UTC)</div>
    </div>
  </div>

  <div class="grid grid-2">
    <div class="card">
      <h2>Tu API key</h2>
      <p>Úsala en <code>?apikey=</code> o en el header <code>x-api-key</code>. No la compartas.</p>
      <div class="keybox">
        <span class="key-text" id="key-value" data-real="${esc(user.apiKey)}">${esc(user.apiKey.slice(0, 10) + '••••••••••••')}</span>
        <button class="btn btn-sm btn-ghost" data-act="toggle-key">Ver</button>
        <button class="btn btn-sm btn-primary" data-act="copy-key">Copiar</button>
      </div>
      <p style="margin-top:12px">Cambios de key disponibles: <strong style="color:var(--neon)">${esc(changesLabel(user))}</strong></p>
      <p style="margin-top:14px;margin-bottom:8px;color:var(--muted);font-size:12.5px">Prueba rápida:</p>
      <div class="keybox" style="border-style:solid;font-size:11.5px">curl "${location.origin}/api/health" -H "x-api-key: ${esc(user.apiKey.slice(0, 14))}…"</div>
      <div style="margin-top:14px"><button class="btn btn-sm btn-ghost" data-act="goto-endpoints">Ver todos los endpoints →</button></div>
    </div>

    <div class="card">
      <h2>Cuota de hoy</h2>
      <p>Cada endpoint cuenta por separado. Los límites se reinician a las 00:00 UTC.</p>
      <div style="margin-top:14px">${quotaRows || '<p>Sin datos todavía.</p>'}</div>
    </div>
  </div>

  <div class="grid grid-2" style="margin-top:16px">
    <div class="card">
      <h2>Top 5 usuarios</h2>
      <p>Los que más solicitudes hicieron en la API.</p>
      <div id="leaderboard-mini" style="margin-top:14px"><p>Cargando…</p></div>
    </div>
    <div class="card" style="display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:12px">
      <h2>Comunidad API Wilker</h2>
      <p>Novedades, sorteos y soporte directo en el canal oficial.</p>
      <a class="btn btn-wa" href="https://whatsapp.com/channel/0029Vb7ntULLY6d8uOvyDy0C" target="_blank" rel="noopener">Seguir canal de WhatsApp</a>
      <a class="btn btn-ghost" href="https://wa.me/584125877491" target="_blank" rel="noopener">Hablar con el owner</a>
    </div>
  </div>`;
}

function leaderboardMarkup(list) {
  if (!list || !list.length) return '<p>Todavía nadie hizo solicitudes.</p>';
  return list
    .map(
      (u) => `<div class="rank-card top${u.rank}" style="margin-bottom:10px">
        <div class="rank-num">${u.rank}</div>
        <img src="${avatarOf({ username: u.username, avatar: u.avatar })}" alt="" />
        <div class="rank-body">
          <strong>${esc(u.username)}</strong>
          <small>${planBadge(u.plan)}</small>
        </div>
        <span class="rank-count">${fmtNumber(u.totalRequests)}</span>
      </div>`
    )
    .join('');
}

/* ============================== ENDPOINTS ============================= */

function renderEndpoints() {
  if (!state.catalog) return '<div class="card"><p>Cargando catálogo…</p></div>';
  const cats = state.catalog.categories;
  const chips = [{ id: 'all', name: 'Todos', emoji: '✦' }, ...cats]
    .map(
      (c) =>
        `<button class="chip ${state.filter === c.id ? 'active' : ''}" data-filter="${c.id}">${c.emoji || ''} ${esc(c.name)}</button>`
    )
    .join('');

  const list = state.catalog.endpoints.filter((ep) => state.filter === 'all' || ep.category === state.filter);
  const cards = list
    .map((ep) => {
      const cat = cats.find((c) => c.id === ep.category);
      const params = ep.params
        .map((p) => `<span class="ep-param"><b>${esc(p.name)}</b>${p.required ? '*' : ''}</span>`)
        .join('');
      return `<div class="card endpoint-card">
        <div class="ep-head">
          <span class="method">${ep.method}</span>
          <h3>${esc(ep.name)}</h3>
          <span class="ep-cat" style="margin-left:auto;color:${cat?.color || 'var(--muted)'}">${esc(cat?.name || ep.category)}</span>
        </div>
        <div class="ep-path">${esc(ep.path)}</div>
        <p class="ep-desc">${esc(ep.description)}</p>
        <div class="ep-params">${params}</div>
        <div class="ep-actions">
          <button class="btn btn-sm btn-primary" data-act="test" data-id="${ep.id}">Probar ahora</button>
          <button class="btn btn-sm btn-ghost" data-act="copy-curl" data-id="${ep.id}">Copiar comando</button>
          <button class="btn btn-sm btn-ghost" data-act="copy-url" data-id="${ep.id}">Copiar URL</button>
        </div>
      </div>`;
    })
    .join('');

  return `
    <div class="section-title">Endpoints <small>${state.catalog.endpoints.length} rutas documentadas</small></div>
    <div class="filters">${chips}</div>
    <div class="grid grid-2">${cards}</div>`;
}

function endpointById(id) {
  return (state.catalog?.endpoints || []).find((ep) => ep.id === id);
}

function buildQuery(ep, values = {}, key = state.user.apiKey) {
  const parts = [];
  for (const param of ep.params) {
    const value = values[param.name];
    if (value !== undefined && value !== '') parts.push(`${param.name}=${encodeURIComponent(value)}`);
  }
  if (key && ep.quota) parts.push(`apikey=${encodeURIComponent(key)}`);
  return parts.join('&');
}

function curlFor(ep) {
  const example = {};
  for (const param of ep.params) example[param.name] = param.example || '';
  const query = buildQuery(ep, example);
  const url = `${location.origin}${ep.path}${query ? '?' + query : ''}`;
  return `curl -s "${url}" -H "x-api-key: ${state.user.apiKey}"`;
}

function openTestModal(ep) {
  const fields = ep.params
    .map(
      (p) => `<label class="field"><span>${esc(p.name)}${p.required ? ' *' : ''} — ${esc(p.description || '')}</span>
        <input name="${esc(p.name)}" value="${esc(p.example || '')}" placeholder="${esc(p.example || '')}" /></label>`
    )
    .join('');

  const modal = document.createElement('div');
  modal.className = 'modal-back';
  modal.innerHTML = `<div class="modal">
    <h3>${esc(ep.name)}</h3>
    <p class="modal-sub">${ep.method} ${esc(ep.path)}</p>
    <form id="test-form" style="display:flex;flex-direction:column;gap:12px">
      ${fields || '<p class="hint">Este endpoint no necesita parámetros.</p>'}
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-close>Cerrar</button>
        <button type="submit" class="btn btn-primary">Ejecutar</button>
      </div>
    </form>
    <div id="test-output"></div>
  </div>`;

  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.addEventListener('click', (event) => {
    if (event.target === modal || event.target.hasAttribute('data-close')) close();
  });

  $('#test-form', modal).addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target).entries());
    const query = buildQuery(ep, values);
    const url = `${ep.path}${query ? '?' + query : ''}`;
    const output = $('#test-output', modal);
    output.innerHTML = '<p class="hint" style="margin-top:14px">Ejecutando…</p>';

    const started = performance.now();
    try {
      const res = await fetch(url, { headers: { 'x-api-key': state.user.apiKey } });
      const ms = Math.round(performance.now() - started);
      const type = res.headers.get('content-type') || '';
      if (!type.includes('json')) {
        output.innerHTML = `<p class="hint" style="margin-top:14px">Respuesta binaria (${esc(type)}) en ${ms} ms. <a href="${esc(url)}" target="_blank">Abrir archivo</a></p>`;
        return;
      }
      const data = await res.json();
      const download =
        data?.result?.download_url ||
        data?.result?.video?.no_watermark ||
        data?.result?.matched?.download_url ||
        data?.result?.downloadUrl;
      output.innerHTML = `
        <p class="hint" style="text-align:left;margin-top:16px">
          <strong style="color:${res.ok ? 'var(--neon)' : 'var(--danger)'}">HTTP ${res.status}</strong> · ${ms} ms
        </p>
        <pre class="json">${esc(JSON.stringify(data, null, 2))}</pre>
        ${download ? `<div class="modal-actions" style="justify-content:flex-start"><a class="btn btn-primary btn-sm" href="${esc(download)}" target="_blank" rel="noopener">Descargar resultado</a></div>` : ''}`;
      loadMe();
    } catch (err) {
      output.innerHTML = `<p class="hint" style="margin-top:14px;color:var(--danger)">${esc(err.message)}</p>`;
    }
  });
}

/* ================================ SHOP ================================ */

function renderShop() {
  const shop = state.shop;
  if (!shop) return '<div class="card"><p>Cargando tienda…</p></div>';

  const packs = shop.coinPacks
    .map(
      (pack) => `<div class="card price-card ${pack.best ? 'best' : ''}">
        <span class="badge">${esc(pack.tag)}</span>
        <div class="coins" style="font-size:22px"><span class="coin-dot"></span>${fmtNumber(pack.coins)} coins</div>
        <div class="price">$${pack.price} <small>USD</small></div>
        <p>≈ $${(pack.price / pack.coins).toFixed(4)} por coin. Se abona en USD por WhatsApp.</p>
        <button class="btn btn-wa" data-act="buy-coins" data-id="${pack.id}">Comprar por WhatsApp</button>
      </div>`
    )
    .join('');

  const plans = shop.plans
    .filter((p) => p.key !== 'free')
    .map(
      (plan) => `<div class="card price-card">
        <span class="badge ${plan.key}">${plan.emoji} ${esc(plan.name)}</span>
        <div class="price">${fmtNumber(plan.coins)} <small>coins</small></div>
        <p>${plan.daily} solicitudes por endpoint al día · ${plan.days} días</p>
        <ul class="plan-perks">${plan.perks.map((perk) => `<li>${esc(perk)}</li>`).join('')}</ul>
        <button class="btn ${plan.key === 'premium' ? 'btn-primary' : plan.key === 'pro' ? 'btn-blue' : 'btn-violet'}" data-act="buy-plan" data-id="${plan.key}">
          Activar ${esc(plan.name)}
        </button>
      </div>`
    )
    .join('');

  return `
  <div class="section-title">Tienda <small>tu saldo: ${fmtNumber(state.user.coins)} coins</small></div>
  <p style="color:var(--muted);font-size:13.5px;max-width:820px;margin-bottom:22px">
    Los coins se compran por WhatsApp y el owner los acredita a tu cuenta. Con 500 coins activas el plan
    <strong>Premium</strong> (1500 solicitudes diarias por endpoint) durante 30 días. Los precios cubren
    ancho de banda de los proxies, CPU de conversión MP3 y el mantenimiento de los scrapers.
  </p>
  <h3 style="margin:0 0 12px;font-size:16px;color:var(--neon)">1 · Comprar coins</h3>
  <div class="grid grid-4" style="margin-bottom:28px">${packs}</div>
  <h3 style="margin:0 0 12px;font-size:16px;color:var(--neon)">2 · Cambiar coins por un plan</h3>
  <div class="grid grid-3">${plans}</div>`;
}

async function buyCoins(packId) {
  try {
    const data = await api('/api/shop/coins', { method: 'POST', body: { packId } });
    window.open(data.result.whatsapp_url, '_blank', 'noopener');
    toast('Abriendo WhatsApp para completar tu compra…');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function buyPlan(plan) {
  if (!confirm(`¿Activar el plan ${plan} con tus coins?`)) return;
  try {
    const data = await api('/api/shop/plan', { method: 'POST', body: { plan } });
    state.user = data.result;
    state.shop = null;
    applyUser();
    toast(data.message || 'Plan activado');
    render();
    loadShop();
    loadMe();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* =============================== RANKING ============================= */

function renderRanking() {
  return `
    <div class="section-title">Ranking global <small>top 5 por solicitudes</small></div>
    <div class="podium" id="podium"><div class="card"><p>Cargando ranking…</p></div></div>
    <div class="card" style="margin-top:18px">
      <h3>¿Cómo subir?</h3>
      <p>Cada llamada a un endpoint suma 1 solicitud a tu contador total. Los primeros 5 aparecen aquí y en el panel de todos.</p>
    </div>`;
}

async function loadRanking() {
  try {
    const data = await api('/api/leaderboard');
    const list = data.result;
    const podium = $('#podium');
    if (!podium) return;
    if (!list.length) {
      podium.innerHTML = '<div class="card"><p>Todavía nadie hizo solicitudes.</p></div>';
      return;
    }
    podium.innerHTML = list
      .map(
        (u) => `<div class="rank-card top${u.rank}">
          <div class="rank-num">${u.rank}</div>
          <img src="${avatarOf({ username: u.username, avatar: u.avatar })}" alt="" />
          <div class="rank-body">
            <strong>${esc(u.username)}</strong>
            <small>${planBadge(u.plan)}</small>
          </div>
          <span class="rank-count">${fmtNumber(u.totalRequests)}</span>
        </div>`
      )
      .join('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* =============================== PROFILE ============================= */

function renderProfile() {
  const user = state.user;
  const pwAvailableAt = user.passwordChangeAvailableAt ? new Date(user.passwordChangeAvailableAt) : null;
  const pwWait = pwAvailableAt ? Math.max(0, pwAvailableAt.getTime() - Date.now()) : 0;
  const pwLocked = pwWait > 0;
  const waitLabel = pwWait >= 3600000 ? `${Math.ceil(pwWait / 3600000)} h` : `${Math.max(1, Math.ceil(pwWait / 60000))} min`;
  return `
  <div class="section-title">Mi perfil <small>personaliza tu cuenta</small></div>
  <div class="card profile-head" style="margin-bottom:16px">
    <div class="avatar-wrap">
      <img id="profile-avatar" src="${avatarOf(user)}" alt="Foto de perfil" />
      <label for="avatar-input" title="Cambiar foto">✎</label>
      <input type="file" id="avatar-input" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" />
    </div>
    <div style="flex:1;min-width:200px">
      <h2 style="font-size:22px;margin:0">${esc(user.username)}</h2>
      <p>${esc(user.email)}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        ${planBadge(user.plan)}
        <span class="badge free">${fmtNumber(user.totalRequests)} solicitudes</span>
        <span class="badge free">${fmtNumber(user.coins)} coins</span>
      </div>
    </div>
  </div>

  <div class="grid grid-2">
    <div class="card">
      <h2>Cambiar nombre</h2>
      <p>Tu nombre es visible en el ranking y en el panel del owner.</p>
      <form id="name-form" style="margin-top:14px;display:flex;flex-direction:column;gap:12px">
        <label class="field"><span>Nombre de usuario</span>
          <input name="username" value="${esc(user.username)}" minlength="3" maxlength="24" required />
        </label>
        <button class="btn btn-primary" type="submit">Guardar nombre</button>
      </form>
    </div>

    <div class="card">
      <h2>Cambiar API key</h2>
      <p>Plan Free: 1 cambio. Premium, Pro y Super Pro: cambios ilimitados. Al guardar, la key anterior deja de funcionar.</p>
      <form id="key-form" style="margin-top:14px;display:flex;flex-direction:column;gap:12px">
        <label class="field"><span>Nueva key personalizada (opcional)</span>
          <input name="newKey" placeholder="mi_key_secreta_2026" minlength="12" maxlength="64" />
        </label>
        <button class="btn btn-blue" type="submit">Generar / guardar key</button>
      </form>
      <div class="keybox">
        <span class="key-text">${esc(user.apiKey)}</span>
        <button class="btn btn-sm btn-ghost" data-act="copy-key">Copiar</button>
      </div>
      <p style="margin-top:10px">Cambios restantes: <strong style="color:var(--neon)">${esc(changesLabel(user))}</strong></p>
    </div>
  </div>

  <div class="card" style="margin-top:16px">
    <h2>Cambiar contraseña</h2>
    <p>Por seguridad puedes cambiarla <strong>1 vez cada 24 horas</strong>. Necesitas escribir tu contraseña actual.</p>
    <form id="password-form" style="margin-top:14px;display:flex;flex-direction:column;gap:12px;max-width:560px">
      <label class="field"><span>Contraseña actual</span>
        <div class="pw-wrap">
          <input type="password" name="currentPassword" autocomplete="current-password" required />
          <button type="button" class="pw-eye" data-pw-toggle aria-label="Mostrar contraseña">Ver</button>
        </div>
      </label>
      <div class="grid grid-2" style="gap:12px">
        <label class="field"><span>Nueva contraseña</span>
          <div class="pw-wrap">
            <input type="password" name="newPassword" minlength="6" autocomplete="new-password" required />
            <button type="button" class="pw-eye" data-pw-toggle aria-label="Mostrar contraseña">Ver</button>
          </div>
        </label>
        <label class="field"><span>Repetir nueva contraseña</span>
          <div class="pw-wrap">
            <input type="password" name="confirmPassword" minlength="6" autocomplete="new-password" required />
            <button type="button" class="pw-eye" data-pw-toggle aria-label="Mostrar contraseña">Ver</button>
          </div>
        </label>
      </div>
      <button class="btn btn-primary" type="submit" ${pwLocked ? 'disabled' : ''}>
        ${pwLocked ? `Disponible en ${waitLabel}` : 'Guardar contraseña'}
      </button>
    </form>
    <p class="hint" style="margin-top:10px">${pwLocked ? `Ya cambiaste tu contraseña. Podrás volver a cambiarla en ${waitLabel}.` : 'Tu contraseña está lista para cambiarse.'}</p>
  </div>

  <div class="card" style="margin-top:16px">
    <h2>Tu plan</h2>
    <p>${esc(user.planName || 'Free')}${user.planExpiresAt ? ' · vence ' + new Date(user.planExpiresAt).toLocaleDateString('es-VE') : ''} · ${
      user.dailyLimit ? user.dailyLimit + ' solicitudes por endpoint al día' : 'solicitudes ilimitadas'
    }</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
      ${user.role === 'admin' ? '' : '<button class="btn btn-primary" data-act="goto-shop">Mejorar plan</button>'}
      <button class="btn btn-ghost" data-act="goto-endpoints">Endpoints</button>
      <a class="btn btn-ghost" href="https://wa.me/584125877491" target="_blank" rel="noopener">Soporte por WhatsApp</a>
    </div>
  </div>`;
}

async function uploadAvatar(file) {
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) return toast('La imagen supera 2 MB', 'error');
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = await api('/api/me/avatar', { method: 'PUT', body: { dataUrl: reader.result } });
      state.user = data.result;
      applyUser();
      render();
      toast('Foto actualizada');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  reader.readAsDataURL(file);
}

/* ================================ ADMIN ============================== */

function renderAdmin() {
  return `
  <div class="section-title">Panel del owner <small>solo ${esc(state.user.email)}</small></div>
  <div class="grid grid-4" id="admin-stats" style="margin-bottom:18px"></div>
  <div class="card">
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px">
      <h2 style="margin:0">Usuarios registrados</h2>
      <input class="input-mini" id="admin-search" placeholder="Buscar usuario…" style="margin-left:auto;width:200px" />
      <button class="btn btn-sm btn-ghost" data-act="reload-users">Actualizar</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Usuario</th><th>Contraseña</th><th>Plan</th><th>Coins</th><th>Hoy</th><th>Total</th><th>Acciones</th>
        </tr></thead>
        <tbody id="admin-users"><tr><td colspan="7">Cargando…</td></tr></tbody>
      </table>
    </div>
  </div>

  <div class="card" style="margin-top:16px">
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px">
      <h2 style="margin:0">Consola de logs de la API</h2>
      <span class="hint" style="margin-left:auto">Solo el owner puede verla</span>
      <button class="btn btn-sm btn-ghost" data-act="reload-logs">Actualizar</button>
      <button class="btn btn-sm btn-danger" data-act="clear-logs">Limpiar</button>
    </div>
    <pre id="admin-logs" class="json" style="max-height:360px;overflow:auto;margin:0;white-space:pre-wrap"></pre>
  </div>`;
}

async function loadAdmin() {
  try {
    const [stats, users, logs] = await Promise.all([api('/api/admin/stats'), api('/api/admin/users'), api('/api/admin/logs?limit=200')]);
    const s = stats.result;
    const box = $('#admin-stats');
    if (box) {
      box.innerHTML = `
        <div class="stat"><div class="stat-label">Usuarios</div><div class="stat-value green">${fmtNumber(s.totalUsers)}</div><div class="stat-sub">${s.banned} suspendidos</div></div>
        <div class="stat"><div class="stat-label">Solicitudes</div><div class="stat-value blue">${fmtNumber(s.totalRequests)}</div><div class="stat-sub">acumuladas</div></div>
        <div class="stat"><div class="stat-label">Coins</div><div class="stat-value" style="color:#ffd166">${fmtNumber(s.coinsInCirculation)}</div><div class="stat-sub">en circulación</div></div>
        <div class="stat"><div class="stat-label">Planes</div><div class="stat-value" style="font-size:16px">${Object.entries(s.byPlan).map(([k, v]) => `${k}:${v}`).join(' · ')}</div><div class="stat-sub">distribución</div></div>`;
    }
    renderAdminUsers(users.result);
    renderAdminLogs(logs.result);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderAdminUsers(users) {
  const body = $('#admin-users');
  if (!body) return;
  body.innerHTML = users
    .map(
      (u) => `<tr data-uid="${u.id}">
        <td>
          <div style="display:flex;align-items:center;gap:9px">
            <img src="${avatarOf(u)}" style="width:30px;height:30px;border-radius:50%;object-fit:cover" alt="" />
            <div><strong>${esc(u.username)}</strong><br /><small style="color:var(--muted)">${esc(u.email)}</small></div>
          </div>
          ${u.banned ? '<span class="badge" style="background:rgba(255,77,109,.15);color:#ff8ba0">suspendido</span>' : ''}
        </td>
        <td><code class="pw-view" title="${esc(u.password || 'No disponible')}">${esc(u.password || 'No disponible')}</code></td>
        <td>
          ${u.role === 'admin'
            ? '<span class="badge admin">Owner</span>'
            : `<select class="select-mini" data-act="plan">
                ${['free', 'premium', 'pro', 'superpro']
                  .map((p) => `<option value="${p}" ${u.plan === p ? 'selected' : ''}>${p}</option>`)
                  .join('')}
              </select>`}
        </td>
        <td>
          <div class="mini">
            <span style="color:#ffd166;font-weight:700">${fmtNumber(u.coins)}</span>
            <input class="input-mini" type="number" min="0" placeholder="+coins" data-coins />
            <button class="btn btn-sm btn-ghost" data-act="add-coins">+</button>
          </div>
        </td>
        <td>${u.usage?.endpoints?.reduce((sum, e) => sum + e.used, 0) || 0}</td>
        <td>${fmtNumber(u.totalRequests)}</td>
        <td>
          <div class="mini">
            <button class="btn btn-sm btn-ghost" data-act="set-coins">Fijar coins</button>
            <button class="btn btn-sm btn-ghost" data-act="password">Clave</button>
            ${u.role === 'admin'
              ? ''
              : `<button class="btn btn-sm btn-ghost" data-act="ban">${u.banned ? 'Activar' : 'Suspender'}</button>
                 <button class="btn btn-sm btn-danger" data-act="delete">Eliminar</button>`}
          </div>
        </td>
      </tr>`
    )
    .join('') || '<tr><td colspan="7">Sin usuarios.</td></tr>';
}

function renderAdminLogs(result) {
  const node = $('#admin-logs');
  if (!node) return;
  const logs = result?.logs || [];
  if (!logs.length) {
    node.textContent = 'Sin logs todavía.';
    return;
  }
  node.textContent = logs
    .map((l) => `${l.time}  ${l.method} ${l.path}  ${l.status}  ${l.ms}ms${l.user ? '  ' + l.user : ''}`)
    .join('\n');
}

/* ============================== BINDINGS ============================= */

function bindView() {
  if (state.view === 'dashboard') {
    const node = $('#leaderboard-mini');
    if (node) {
      api('/api/leaderboard')
        .then((data) => (node.innerHTML = leaderboardMarkup(data.result)))
        .catch(() => {
          node.innerHTML = '<p>No disponible.</p>';
        });
    }
  }
  if (state.view === 'ranking') loadRanking();
  if (state.view === 'admin') loadAdmin();
}

$('#view').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-act]');
  const filterChip = event.target.closest('[data-filter]');

  if (filterChip) {
    state.filter = filterChip.dataset.filter;
    render();
    return;
  }
  if (!button) return;

  const act = button.dataset.act;
  const id = button.dataset.id;

  if (act === 'toggle-key') {
    const node = $('#key-value');
    const real = node.dataset.real;
    const shown = node.dataset.shown === '1';
    node.textContent = shown ? real.slice(0, 10) + '••••••••••••' : real;
    node.dataset.shown = shown ? '0' : '1';
    button.textContent = shown ? 'Ver' : 'Ocultar';
    return;
  }
  if (act === 'copy-key') {
    copyText(state.user.apiKey, 'API key copiada');
    return;
  }
  if (act === 'copy-curl') {
    const ep = endpointById(id);
    if (ep) copyText(curlFor(ep), 'Comando curl copiado');
    return;
  }
  if (act === 'copy-url') {
    const ep = endpointById(id);
    if (ep) copyText(`${location.origin}${ep.path}`, 'URL copiada');
    return;
  }
  if (act === 'test') {
    const ep = endpointById(id);
    if (ep) openTestModal(ep);
    return;
  }
  if (act === 'buy-coins') {
    buyCoins(id);
    return;
  }
  if (act === 'buy-plan') {
    buyPlan(id);
    return;
  }
  if (act === 'goto-shop') {
    go('shop');
    return;
  }
  if (act === 'goto-endpoints') {
    go('endpoints');
    return;
  }
  if (act === 'reload-shop') {
    state.shop = null;
    render();
    loadShop();
    return;
  }
  if (act === 'reload-users') {
    loadAdmin();
    return;
  }
  if (act === 'reload-logs') {
    api('/api/admin/logs?limit=200')
      .then((data) => renderAdminLogs(data.result))
      .catch((err) => toast(err.message, 'error'));
    return;
  }
  if (act === 'clear-logs') {
    if (!confirm('¿Limpiar todos los logs?')) return;
    api('/api/admin/logs?clear=1')
      .then(() => {
        renderAdminLogs({ logs: [] });
        toast('Logs limpiados');
      })
      .catch((err) => toast(err.message, 'error'));
    return;
  }

  /* acciones de admin: la fila define el usuario */
  const row = button.closest('tr[data-uid]');
  if (!row) return;
  const uid = row.dataset.uid;

  try {
    if (act === 'add-coins') {
      const amount = Number($('[data-coins]', row).value);
      if (!amount) return toast('Escribe una cantidad', 'error');
      const data = await api(`/api/admin/users/${uid}/coins`, { method: 'POST', body: { amount } });
      toast(data.message);
      loadAdmin();
    }
    if (act === 'set-coins') {
      const value = prompt('Nueva cantidad de coins:');
      if (value === null) return;
      const data = await api(`/api/admin/users/${uid}`, { method: 'PATCH', body: { coins: Number(value) } });
      toast(data.message);
      loadAdmin();
    }
    if (act === 'password') {
      const value = prompt('Nueva contraseña para este usuario (mínimo 6 caracteres):');
      if (!value) return;
      const data = await api(`/api/admin/users/${uid}`, { method: 'PATCH', body: { password: value } });
      toast(data.message);
      loadAdmin();
    }
    if (act === 'ban') {
      const banned = button.textContent.trim() === 'Suspender';
      const data = await api(`/api/admin/users/${uid}`, { method: 'PATCH', body: { banned } });
      toast(data.message);
      loadAdmin();
    }
    if (act === 'delete') {
      if (!confirm('¿Eliminar esta cuenta definitivamente?')) return;
      const data = await api(`/api/admin/users/${uid}`, { method: 'DELETE' });
      toast(data.message);
      loadAdmin();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#view').addEventListener('change', async (event) => {
  const select = event.target.closest('select[data-act="plan"]');
  if (select) {
    const row = select.closest('tr[data-uid]');
    try {
      const data = await api(`/api/admin/users/${row.dataset.uid}`, { method: 'PATCH', body: { plan: select.value } });
      toast(data.message);
      loadAdmin();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }
  if (event.target.id === 'avatar-input') uploadAvatar(event.target.files[0]);
});

$('#view').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;

  if (form.id === 'password-form') {
    const values = Object.fromEntries(new FormData(form).entries());
    if (values.newPassword !== values.confirmPassword) return toast('Las contraseñas nuevas no coinciden', 'error');
    try {
      const data = await api('/api/me/password', {
        method: 'POST',
        body: { currentPassword: values.currentPassword, newPassword: values.newPassword },
      });
      state.user = data.result;
      applyUser();
      render();
      toast(data.message || 'Contraseña actualizada');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  if (form.id === 'name-form') {
    const username = new FormData(form).get('username');
    try {
      const data = await api('/api/me', { method: 'PATCH', body: { username } });
      state.user = data.result;
      applyUser();
      render();
      toast(data.message || 'Nombre actualizado');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  if (form.id === 'key-form') {
    const newKey = new FormData(form).get('newKey');
    if (!confirm('¿Cambiar tu API key? La anterior dejará de funcionar.')) return;
    try {
      const data = await api('/api/me/apikey', { method: 'POST', body: { newKey: newKey || undefined } });
      state.user = data.result;
      applyUser();
      render();
      toast('API key actualizada');
    } catch (err) {
      toast(err.message, 'error');
    }
  }
});

$('#view').addEventListener('input', (event) => {
  if (event.target.id !== 'admin-search') return;
  const query = event.target.value.toLowerCase();
  $$('#admin-users tr[data-uid]').forEach((row) => {
    row.style.display = row.textContent.toLowerCase().includes(query) ? '' : 'none';
  });
});

/* ======================= MOSTRAR / OCULTAR CLAVE ===================== */

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-pw-toggle]');
  if (!button) return;
  const input = button.parentElement.querySelector('input');
  if (!input) return;
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  button.textContent = showing ? 'Ver' : 'Ocultar';
  button.setAttribute('aria-label', showing ? 'Mostrar contraseña' : 'Ocultar contraseña');
});

/* ============================ MUSIC PLAYER =========================== */

const player = {
  tracks: [],
  index: 0,
  audio: $('#audio'),
  playing: false,
  listRendered: false,
};

function renderTrack(track) {
  $('#track-title').textContent = track.title;
  $('#track-artist').textContent = track.artist;
}

function playTrack(index, autoplay = true) {
  if (!player.tracks.length) return;
  player.index = (index + player.tracks.length) % player.tracks.length;
  const track = player.tracks[player.index];
  player.audio.src = track.stream;
  renderTrack(track);
  $$('#player-list .track-item').forEach((node, i) => node.classList.toggle('active', i === player.index));
  if (autoplay) {
    player.audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }
}

function setPlaying(playing) {
  player.playing = playing;
  $('#player').classList.toggle('paused', !playing);
  $('#player-toggle').textContent = playing ? '⏸' : '▶';
}

function renderPlayerList() {
  if (player.listRendered) return;
  const list = $('#player-list');
  list.innerHTML = player.tracks
    .map(
      (track, i) => `<div class="track-item ${i === player.index ? 'active' : ''}" data-index="${i}">
        <img src="${esc(track.artwork || '')}" alt="" loading="lazy" />
        <div><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></div>
      </div>`
    )
    .join('');
  player.listRendered = true;
}

async function loadPlaylist() {
  try {
    const res = await fetch('/api/music/playlist');
    const data = await res.json();
    player.tracks = data.result?.tracks || [];
    if (!player.tracks.length) {
      $('#track-title').textContent = 'Sin música disponible';
      return;
    }
    /* la lista se pinta solo al abrirla, para no crear 40 nodos al entrar */
    playTrack(0, false);
  } catch {
    $('#track-title').textContent = 'No se pudo cargar la música';
  }
}

$('#player-toggle').addEventListener('click', () => {
  if (!player.tracks.length) return loadPlaylist();
  if (player.playing) {
    player.audio.pause();
    setPlaying(false);
  } else {
    if (!player.audio.src) playTrack(player.index, true);
    else player.audio.play().then(() => setPlaying(true)).catch(() => {});
  }
});

$('#player-next').addEventListener('click', () => playTrack(player.index + 1, true));

$('#player-expand').addEventListener('click', () => {
  const open = $('#player').classList.toggle('expanded');
  if (open) renderPlayerList();
});

$('#player-list').addEventListener('click', (event) => {
  const item = event.target.closest('[data-index]');
  if (item) playTrack(Number(item.dataset.index), true);
});

player.audio.addEventListener('timeupdate', () => {
  if (!player.audio.duration) return;
  const pct = player.audio.currentTime / player.audio.duration;
  // transform en vez de width: no fuerza recalculo de layout en cada tick
  $('#progress-bar').style.transform = `scaleX(${pct})`;
});

player.audio.addEventListener('ended', () => playTrack(player.index + 1, true));
player.audio.addEventListener('play', () => setPlaying(true));
player.audio.addEventListener('pause', () => setPlaying(false));

/* ========================= DESCARGAS DE MUSICA (por usuario) ============== */

let musicSearchResults = [];

function toggleDownloadPanel() {
  const panel = $('#player-download-panel');
  if (!panel) return;
  const open = panel.hasAttribute('hidden');
  panel.toggleAttribute('hidden', !open);
  if (open) {
    loadMusicLibrary();
    $('#pd-query')?.focus();
  }
}

async function searchMusicByName() {
  const input = $('#pd-query');
  const q = (input?.value || '').trim();
  if (!q) return toast('Escribe un nombre', 'error');
  const results = $('#pd-results');
  if (results) results.innerHTML = '<p class="hint">Buscando…</p>';
  try {
    const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}&limit=8`);
    const data = await res.json();
    musicSearchResults = data.result?.tracks || [];
    const list = Array.isArray(musicSearchResults) ? musicSearchResults : [];
    if (!list.length) {
      if (results) results.innerHTML = '<p class="hint">Sin resultados.</p>';
      return;
    }
    if (results) {
      results.innerHTML = list
        .map(
          (t, i) => `<div class="pd-result">
            <img src="${esc(t.artwork || '')}" alt="" />
            <div><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></div>
            <button class="btn btn-sm btn-primary" data-act="dl-music" data-idx="${i}">Guardar</button>
          </div>`
        )
        .join('');
    }
  } catch (err) {
    if (results) results.innerHTML = `<p class="hint" style="color:var(--danger)">${esc(err.message)}</p>`;
  }
}

async function downloadMusicTrack(track) {
  if (!state.token) return toast('Inicia sesión para guardar música', 'error');
  try {
    const data = await api('/api/music/download', { method: 'POST', body: { track } });
    toast(data.message || 'Guardado');
    loadMusicLibrary();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadMusicLibrary() {
  const node = $('#pd-library');
  if (!node) return;
  if (!state.token) {
    node.innerHTML = '<p class="hint">Inicia sesión para ver tus descargas.</p>';
    return;
  }
  node.innerHTML = '<p class="hint">Cargando…</p>';
  try {
    const data = await api('/api/music/library');
    const tracks = data.result?.tracks || [];
    if (!tracks.length) {
      node.innerHTML = '<p class="hint">Aún no has guardado canciones.</p>';
      return;
    }
    node.innerHTML = tracks
      .map(
        (t) => `<div class="pd-lib-item">
          <img src="${esc(t.artwork || '')}" alt="" />
          <div><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></div>
          <button class="btn btn-sm btn-danger" data-act="del-music" data-id="${esc(t.id)}">✕</button>
        </div>`
      )
      .join('');
  } catch (err) {
    node.innerHTML = `<p class="hint" style="color:var(--danger)">${esc(err.message)}</p>`;
  }
}

async function deleteMusicTrack(id) {
  if (!confirm('¿Eliminar esta canción de tus descargas?')) return;
  try {
    await api(`/api/music/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('Eliminada');
    loadMusicLibrary();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ---------- eventos del panel de descarga de musica ---------- */
$('#player-download')?.addEventListener('click', toggleDownloadPanel);
$('#pd-search')?.addEventListener('click', searchMusicByName);
$('#pd-query')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchMusicByName(); });
$('#pd-reload')?.addEventListener('click', loadMusicLibrary);

$('#player-download-panel')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'dl-music') {
    const idx = Number(btn.dataset.idx);
    const track = musicSearchResults[idx];
    if (track) downloadMusicTrack(track);
  }
  if (act === 'del-music') deleteMusicTrack(btn.dataset.id);
});

/* ================================= INIT ============================== */

async function init() {
  $('#year').textContent = new Date().getFullYear();
  loadPlaylist();

  if (!state.token) {
    showAuth();
    return;
  }

  loadCatalog();
  loadShop();
  try {
    const data = await api('/api/me');
    state.user = data.user;
    state.usage = data.usage;
    applyUser();
    showApp();
    go('dashboard');
  } catch {
    showAuth();
  }
}

init();
