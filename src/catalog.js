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
    description: 'Descarga la pista y su portada (fuente libre emparejada).',
  },
  {
    id: 'music',
    name: 'Musica / Reggaeton',
    emoji: '\u{1F3B6}',
    color: '#b26bff',
    description: 'Catalogo libre de musica (reggaeton, rap) usado por el reproductor flotante.',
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
    description: 'Convierte un video de YouTube a MP3 (192 kbps). Devuelve JSON con un enlace de descarga propio.',
    params: [{ name: 'url', required: true, example: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', description: 'URL o ID del video' }],
    quota: true,
  },
  {
    id: 'ytmp4',
    category: 'youtube',
    method: 'GET',
    path: '/api/download/ytmp4',
    name: 'YouTube MP4',
    description: 'Devuelve el video de YouTube en MP4 con audio, en la mejor calidad progresiva disponible.',
    params: [{ name: 'url', required: true, example: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', description: 'URL o ID del video' }],
    quota: true,
  },
  /* -------------------------------- TikTok ------------------------------ */
  {
    id: 'tiktok',
    category: 'tiktok',
    method: 'GET',
    path: '/api/download/tiktok',
    name: 'TikTok Download',
    description: 'Video sin marca de agua, HD, audio MP3 y fotos de carrusel.',
    params: [{ name: 'url', required: true, example: 'https://www.tiktok.com/@scout2015/video/6718335390845095173', description: 'URL del video' }],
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
      { name: 'q', required: true, example: 'reggaeton', description: 'Texto a buscar' },
      { name: 'count', required: false, example: '12', description: 'Cantidad de resultados (1-30)' },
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
    params: [{ name: 'url', required: true, example: 'https://www.facebook.com/watch/?v=10153231379946729', description: 'URL del video o reel' }],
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
    params: [{ name: 'url', required: true, example: 'https://www.pinterest.com/pin/99360735500167749/', description: 'URL del pin' }],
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
      { name: 'q', required: true, example: 'reggaeton aesthetic', description: 'Texto a buscar' },
      { name: 'count', required: false, example: '20', description: 'Cantidad de resultados (1-50)' },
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
    params: [{ name: 'text', required: true, example: 'hola que tal', description: 'Texto de la imagen' }],
    quota: true,
  },
  {
    id: 'bratvideo',
    category: 'brat',
    method: 'GET',
    path: '/api/bratvideo',
    name: 'Brat Video',
    description: 'Devuelve un MP4 de 3 segundos con el texto brat y un movimiento sutil.',
    params: [{ name: 'text', required: true, example: 'hola que tal', description: 'Texto del video' }],
    quota: true,
  },
  /* -------------------------------- Spotify ----------------------------- */
  {
    id: 'spotify',
    category: 'spotify',
    method: 'GET',
    path: '/api/download/spotify',
    name: 'Spotify Download',
    description: 'Descarga MP3 + portada de una pista de Spotify usando el catalogo libre emparejado.',
    params: [{ name: 'url', required: true, example: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', description: 'URL de pista, album o playlist' }],
    quota: true,
  },
  {
    id: 'spotifysearch',
    category: 'spotify',
    method: 'GET',
    path: '/api/search/spotify',
    name: 'Spotify Search',
    description: 'Busca pistas y devuelve su version descargable.',
    params: [{ name: 'q', required: true, example: 'cancerbero', description: 'Cancion o artista' }],
    quota: true,
  },
  /* --------------------------------- Musica ----------------------------- */
  {
    id: 'musictrending',
    category: 'music',
    method: 'GET',
    path: '/api/music/trending',
    name: 'Musica Trending',
    description: 'Reggaeton en tendencia para el reproductor flotante.',
    params: [{ name: 'genre', required: false, example: 'Reggaeton', description: 'Genero' }],
    quota: false,
  },
  {
    id: 'musicsearch',
    category: 'music',
    method: 'GET',
    path: '/api/music/search',
    name: 'Musica Search',
    description: 'Busca artistas como Canserbero, Neutro Shorty, Hades 66, Yan Block...',
    params: [{ name: 'q', required: true, example: 'neutro shorty', description: 'Artista o cancion' }],
    quota: false,
  },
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
