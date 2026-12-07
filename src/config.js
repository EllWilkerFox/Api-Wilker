'use strict';

/**
 * Configuracion central de API Wilker.
 * Todo lo editable (planes, coins, admin, whatsapp) vive aqui.
 */

const OWNER = {
  name: 'DvWilkerOFC',
  brand: 'API WILKER',
  whatsapp: '584125877491',
  channel: 'https://whatsapp.com/channel/0029Vb7ntULLY6d8uOvyDy0C',
  channelName: 'Sigue el canal de \u{1D683}\u{1D68E}\u{1D686}\u{1D692}\u{1D695}\u{1D694}\u{1D68E}\u{1D68F}\u{1D68C} \u{1D67F}\u{1D695}\u{1D7E0}',
};

// Cuenta del dueno: al iniciar sesion con este correo/clave la cuenta es ADMIN
// (solicitudes ilimitadas y acceso al panel de usuarios).
const ADMIN = {
  email: 'dvwilker40@gmail.com',
  password: 'dvwilker2011',
  username: 'DvWilkerOFC',
};

/**
 * Planes.
 * daily = solicitudes por endpoint por dia.
 * precios justificados: cada solicitud consume ancho de banda del proxy,
 * CPU de ffmpeg (conversion mp3) y llamadas a los scrapers.
 * El plan Free es de cortesia; los planes pagos cubren infraestructura.
 */
const PLANS = {
  free: {
    key: 'free',
    name: 'Free',
    emoji: '\u{1F331}',
    daily: 100,
    coins: 0,
    days: 0,
    apikeyChanges: 1,
    color: '#6b7c8f',
    perks: [
      '100 solicitudes por endpoint al dia',
      'Acceso a todos los endpoints',
      'Cambio de API key 1 sola vez',
      'Ranking global de usuarios',
    ],
  },
  premium: {
    key: 'premium',
    name: 'Premium',
    emoji: '\u26A1',
    daily: 1500,
    coins: 500,
    days: 30,
    apikeyChanges: Infinity,
    color: '#00e5a0',
    perks: [
      '1500 solicitudes por endpoint al dia',
      'API key cambiable sin limite',
      'Cola de descargas prioritaria',
      'Badge Premium en el ranking',
    ],
  },
  pro: {
    key: 'pro',
    name: 'Pro',
    emoji: '\u{1F48E}',
    daily: 3500,
    coins: 1500,
    days: 30,
    apikeyChanges: Infinity,
    color: '#00b3ff',
    perks: [
      '3500 solicitudes por endpoint al dia',
      'Todas las ventajas de Premium',
      'Descargas mp3/mp4 en calidad maxima',
      'Soporte prioritario por WhatsApp',
    ],
  },
  superpro: {
    key: 'superpro',
    name: 'Super Pro',
    emoji: '\u{1F451}',
    daily: 8000,
    coins: 3000,
    days: 30,
    apikeyChanges: Infinity,
    color: '#b26bff',
    perks: [
      '8000 solicitudes por endpoint al dia',
      'Todas las ventajas de Pro',
      'Limite pensado para bots y revendedores',
      'Atencion directa del owner',
    ],
  },
};

/**
 * Paquetes de coins (se pagan por WhatsApp).
 * Precio justificado: 1 coin ~= 1 solicitud extra de valor + costo de pasarela.
 * Los paquetes grandes bajan el precio por coin.
 */
const COIN_PACKS = [
  { id: 'c500', coins: 500, price: 3, tag: 'Inicial' },
  { id: 'c1200', coins: 1200, price: 6, tag: 'Popular', best: false },
  { id: 'c3000', coins: 3000, price: 13, tag: 'Mejor valor', best: true },
  { id: 'c7000', coins: 7000, price: 28, tag: 'Reseller' },
];

// Al comprar 500 coins ya se puede adquirir el plan Premium (1500 req/dia/endpoint).
const PREMIUM_COINS = 500;

const QUOTA = {
  resetHourUTC: 0,
  unlimitedRoles: ['admin'],
};

module.exports = { OWNER, ADMIN, PLANS, COIN_PACKS, PREMIUM_COINS, QUOTA };
