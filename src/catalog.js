'use strict';

/**
 * Catalogo de endpoints: alimenta la documentacion del panel,
 * los botones de "copiar" / "probar" y los contadores de cuota.
 */

const CATEGORIES = [
  {
    id: 'youtube',
    name: 'YouTube',
    emoji: '\u25B6\uFE0F',
    color: '#ff3d5a',
    description: 'Audio en MP3 y video en MP4 a partir de una URL de YouTube.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    emoji: '\u{1F3B5}',
    color: '#25f4ee',
    description: 'Descarga de videos sin marca de agua y busqueda de videos.',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    emoji: '\u{1F4D8}',
    color: '#1877f2',
    description: 'Descarga videos publicos de Facebook en SD o HD.',
  },
  {
    id: 'pinterest',
    name: 'Pinterest',
    emoji: '\u{1F4CC}',
    color: '#e60023',
    description: 'Descarga de imagenes y videos de Pinterest, y busqueda de pins.',
  },
  {
    id: 'brat',
    name: 'Brat',
    emoji: '\u{1F4AC}',
    color: '#f4f4f4',
    description: 'Genera la estetica brat: fondo blanco, texto negro, imagen o video.',
  },
  {
    id: 'spotify',
    name: 'Spotify',
    emoji: '\u{1F3A7}',
    color: '#1db954',
    description: 'Descarga el MP3 de una pista de Spotify y su portada.'
  },
  {
    id: 'system',
    name: 'Sistema',
    emoji: '\u2699\uFE0F',
    color: '#00e5a0',
    description: 'Estado de la API, cuota, ranking y documentacion.',
  },
];

const ENDPOINTS = [
  /* ------------------------------- YouTube ------------------------------ */
  {
    id: 'ytmp3',
    category: 'youtube',
    method: 'GET',
    path: '/api/download/ytmp3',
    name: 'YouTube MP3',
    description: 'Convierte un video de YouTube a MP3 (128 kbps). Devuelve JSON con un enlace de descarga propio.',
    params: [{ name: 'url', required: true, description: 'URL o ID del video' }],
    quota: true,
  },
  {
    id: 'ytmp4',
    category: 'youtube',
    method: 'GET',
    path: '/api/download/ytmp4',
    name: 'YouTube MP4',
    description: 'Descarga un video de YouTube en MP4 (144p a 2160p). Devuelve JSON con un enlace de descarga propio.',
    params: [
      { name: 'url', required: true, description: 'URL o ID del video' },
      { name: 'quality', required: false, description: 'Altura del video: 144, 240, 360, 480, 720, 1080, 1440 o 2160 (por defecto 720)' },
    ],
    quota: true,
  },
  {
    id: 'ytinfo',
    category: 'youtube',
    method: 'GET',
    path: '/api/download/youtube/info',
    name: 'YouTube Info + Formatos',
    description: 'Analiza un enlace de YouTube y devuelve los metadatos del video y la lista de formatos de audio y video disponibles, cada uno con su enlace de descarga.',
    params: [{ name: 'url', required: true, description: 'URL o ID del video' }],
    quota: false,
  },
  {
    id: 'ytsearch',
    category: 'youtube',
    method: 'GET',
    path: '/api/search/youtube',
    name: 'YouTube Search',
    description: 'Busca videos de YouTube por palabra clave.',
    params: [{ name: 'q', required: true, description: 'Texto a buscar' }],
    quota: false,
  },
  /* -------------------------------- TikTok ------------------------------ */
  {
    id: 'tiktok',
    category: 'tiktok',
    method: 'GET',
    path: '/api/download/tiktok',
    name: 'TikTok Download',
    description: 'Video sin marca de agua, HD, audio MP3 y fotos de carrusel.',
    params: [{ name: 'url', required: true, description: 'URL del video' }],
    quota: true,
  },
  {
    id: 'tiktoksearch',
    category: 'tiktok',
    method: 'GET',
    path: '/api/search/tiktok',
    name: 'TikTok Search',
    description: 'Busca videos de TikTok por palabra clave.',
    params: [
      { name: 'q', required: true, description: 'Texto a buscar' },
      { name: 'count', required: false, description: 'Cantidad de resultados (1-30)' },
    ],
    quota: true,
  },
  /* ------------------------------- Facebook ------------------------------ */
  {
    id: 'facebook',
    category: 'facebook',
    method: 'GET',
    path: '/api/download/facebook',
    name: 'Facebook Download',
    description: 'Video publico en MP4, con enlace HD y SD.',
    params: [{ name: 'url', required: true, description: 'URL del video o reel' }],
    quota: true,
  },
  /* ------------------------------- Pinterest ---------------------------- */
  {
    id: 'pinterest',
    category: 'pinterest',
    method: 'GET',
    path: '/api/download/pinterest',
    name: 'Pinterest Download',
    description: 'Imagen original o video MP4 de un pin.',
    params: [{ name: 'url', required: true, description: 'URL del pin' }],
    quota: true,
  },
  {
    id: 'pinterestsearch',
    category: 'pinterest',
    method: 'GET',
    path: '/api/search/pinterest',
    name: 'Pinterest Search',
    description: 'Busca pins por palabra clave (imagenes y videos).',
    params: [
      { name: 'q', required: true, description: 'Texto a buscar' },
      { name: 'count', required: false, description: 'Cantidad de resultados (1-50)' },
    ],
    quota: true,
  },
  /* --------------------------------- Brat ------------------------------- */
  {
    id: 'brat',
    category: 'brat',
    method: 'GET',
    path: '/api/brat',
    name: 'Brat',
    description: 'Devuelve una imagen PNG cuadrada con fondo blanco y el texto en negro.',
    params: [{ name: 'text', required: true, description: 'Texto de la imagen' }],
    quota: true,
  },
  {
    id: 'bratvideo',
    category: 'brat',
    method: 'GET',
    path: '/api/bratvideo',
    name: 'Brat Video',
    description: 'Devuelve un MP4 de 3 segundos con el texto brat y un movimiento sutil.',
    params: [{ name: 'text', required: true, description: 'Texto del video' }],
    quota: true,
  },
  /* -------------------------------- Spotify ----------------------------- */
  {
    id: 'spotify',
    category: 'spotify',
    method: 'GET',
    path: '/api/download/spotify',
    name: 'Spotify Download',
    description: 'Descarga el MP3 y la portada de una pista de Spotify.',
    params: [{ name: 'url', required: true, description: 'URL de pista o ID de 22 caracteres' }],
    quota: true,
  },
  {
    id: 'spotifyplaylist',
    category: 'spotify',
    method: 'GET',
    path: '/api/download/spotify/playlist',
    name: 'Spotify Playlist',
    description: 'Devuelve el nombre de una playlist de Spotify y sus primeras 30 pistas con portada.',
    params: [{ name: 'url', required: true, description: 'URL de playlist' }],
    quota: true,
  },
  {
    id: 'spotifysearch',
    category: 'spotify',
    method: 'GET',
    path: '/api/search/spotify',
    name: 'Spotify Search',
    description: 'Busca pistas de Spotify por palabra clave.',
    params: [{ name: 'q', required: true, description: 'Cancion o artista' }],
    quota: true,
  },
  /* --------------------------------- Musica ----------------------------- */
  /* Los endpoints de biblioteca/descarga de musica son internos del panel
     (reproductor flotante) y no se listan en el catalogo publico. */
  /* -------------------------------- Sistema ----------------------------- */
  {
    id: 'health',
    category: 'system',
    method: 'GET',
    path: '/api/health',
    name: 'Health',
    description: 'Estado del servidor, uptime y version.',
    params: [],
    quota: false,
  },
  {
    id: 'leaderboard',
    category: 'system',
    method: 'GET',
    path: '/api/leaderboard',
    name: 'Top 5 usuarios',
    description: 'Los 5 usuarios con mas solicitudes.',
    params: [],
    quota: false,
  },
  {
    id: 'catalog',
    category: 'system',
    method: 'GET',
    path: '/api/catalog',
    name: 'Catalogo',
    description: 'Documentacion completa de todos los endpoints.',
    params: [],
    quota: false,
  },
];

function catalog() {
  return {
    creator: 'DvWilkerOFC',
    version: '1.0.0',
    auth: 'Envia tu API key con ?apikey=TU_KEY o el header x-api-key',
    categories: CATEGORIES,
    endpoints: ENDPOINTS,
  };
}

module.exports = { CATEGORIES, ENDPOINTS, catalog };
