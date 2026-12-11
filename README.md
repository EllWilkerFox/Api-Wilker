# API WILKER

API multimedia de **descargas y búsquedas** (YouTube MP3/MP4, TikTok, Pinterest, Spotify) y **brat** con
**cuentas, API keys, cuotas diarias, planes, coins, ranking y panel de administración**.
Frontend neón animado (verde/azul) con reproductor de música flotante de reggaetón.

Hecha por **DvWilkerOFC** · WhatsApp: [+58 412-587-7491](https://wa.me/584125877491)
Canal: [Sigue el canal de WhatsApp](https://whatsapp.com/channel/0029Vb7ntULLY6d8uOvyDy0C)

---

## 1. Instalación

```bash
npm install
npm start
# abre http://localhost:3000
```

Requisitos: **Node.js 18+**. `ffmpeg-static` trae el binario de ffmpeg para convertir el MP3
(si falla la descarga del binario, el MP3 responderá 503; reinstala con `npm install ffmpeg-static`).

Variables opcionales:

| Variable            | Uso                                                        |
|---------------------|------------------------------------------------------------|
| `PORT`              | Puerto del servidor (default `3000`)                       |
| `PUBLIC_URL`        | URL pública para los enlaces de descarga                   |
| `TIKTOK_PROXY_URL`  | Proxy residencial opcional para TikTok (`http://user:pass@host:port`) |
| `TIKTOK_COOKIE`     | Cookies de TikTok opcionales para buscar desde IPs bloqueadas |
| `FACEBOOK_COOKIE`   | Cookies de Facebook opcionales para videos con restricción |
| `YOUTUBE_COOKIE`    | Cookies de YouTube (Netscape o header `Cookie`) para evitar el bloqueo "Sign in to confirm you're not a bot" en Render |
| `YOUTUBE_PROXY_URL` | Proxy residencial opcional para YouTube (`http://user:pass@host:port`) |
| `UPSTASH_REDIS_REST_URL` | URL REST de la base de datos Upstash |
| `UPSTASH_REDIS_REST_TOKEN` | Token REST de la base de datos Upstash |

Los datos se guardan en `data/db.json` (usuarios, sesiones, cuotas) y las fotos en `public/avatars/`.

### Base de datos Upstash Redis (gratis)

Render free borra el disco al reiniciar. Con **Upstash Redis** el estado completo (usuarios, sesiones,
API keys, cuotas, planes y coins) queda en la nube. Es una base clave-valor: guarda todo el estado como un
JSON en una sola clave, sin tablas ni SQL.

1. Crea una cuenta gratis en [console.upstash.com](https://console.upstash.com/) (no pide tarjeta).
2. Crea una base **Redis** y elige la región más cercana.
3. Abre la base y entra en **REST API**. Desmarca **Token de solo lectura**: la API necesita escribir.
4. Copia `UPSTASH_REDIS_REST_URL` y el token normal `UPSTASH_REDIS_REST_TOKEN` (no el de solo lectura).
5. En Render, abre tu servicio → **Environment** y crea esas dos variables con sus valores.
6. Guarda y redeploy. En `/api/health` debe aparecer `"database": "upstash"`.

El plan gratis incluye 250 MB y 500.000 comandos al mes. La API agrupa los guardados para no gastar
comandos en cada petición. Si el token es de solo lectura, no podrá guardar. Si no configuras las
variables, sigue funcionando con `data/db.json`.

Las fotos de perfil siguen en `public/avatars/`, igual que antes.

---

## 2. Cuenta del owner (admin)

```
Correo:      dv000000000
Contraseña:  dv000000000
```

Al crear el servidor esa cuenta se crea sola y **siempre entra como admin**:

- Solicitudes **ilimitadas** en todos los endpoints.
- Ve la lista completa de usuarios registrados.
- Puede cambiar plan (premium / pro / superpro), añadir o fijar coins, cambiar nombre, correo y contraseña,
  **ver la contraseña actual de cada usuario**, suspender y **eliminar cuentas**.

Las cuentas Free tienen **100 solicitudes por endpoint por día**; el contador se reinicia a las
**00:00 UTC** (24 h).

---

## 3. Autenticación

Todas las rutas de la API usan la key del usuario:

```
?apikey=TU_KEY      (query)
-H "x-api-key: TU_KEY"   (header, recomendado)
```

El panel (perfil, tienda, admin) usa el token de sesión (`Authorization: Bearer TOKEN`).

### Cuentas

| Método | Ruta                  | Descripción                              |
|--------|-----------------------|------------------------------------------|
| POST   | `/api/auth/register`  | `{username,email,password}` → crea cuenta y devuelve API key |
| POST   | `/api/auth/login`     | `{email,password}` → token de sesión     |
| POST   | `/api/auth/logout`    | Cierra la sesión                          |
| GET    | `/api/me`             | Perfil + cuota                           |
| PATCH  | `/api/me`             | Cambiar nombre / bio                     |
| POST   | `/api/me/password`    | `{currentPassword,newPassword}` — 1 cambio cada 24 h |
| PUT    | `/api/me/avatar`      | `{dataUrl}` foto desde la galería        |
| POST   | `/api/me/apikey`      | Cambiar API key (Free: 1 vez; planes pagos: ilimitado) |

### Tienda

| Método | Ruta                 | Descripción                                    |
|--------|----------------------|------------------------------------------------|
| GET    | `/api/shop`          | Planes y paquetes de coins                      |
| POST   | `/api/shop/coins`    | `{packId}` → enlace de WhatsApp con el mensaje de compra |
| POST   | `/api/shop/plan`     | `{plan}` → paga con coins y activa el plan 30 días |

**Coins → WhatsApp:** al comprar, el servidor arma el mensaje
`"Hola, soy USUARIO (correo) de API Wilker. Quiero comprar N coins..."` y abre `wa.me/584125877491`.

### Admin (solo owner)

| Método | Ruta                            | Descripción                        |
|--------|---------------------------------|------------------------------------|
| GET    | `/api/admin/stats`              | Totales de la API                  |
| GET    | `/api/admin/users`              | Usuarios registrados + su cuota     |
| PATCH  | `/api/admin/users/:id`          | `{plan, coins, addCoins, role, banned, username, email, password, planExpiresAt}` |
| POST   | `/api/admin/users/:id/coins`    | `{amount}` suma o resta coins      |
| DELETE | `/api/admin/users/:id`          | Elimina la cuenta                   |

---

## 4. Endpoints de descarga y búsqueda

Respuesta estándar:

```json
{
  "status": true,
  "creator": "DvWilkerOFC",
  "endpoint": "ytmp3",
  "quota": { "used": 3, "limit": 100, "remaining": 97, "resetsAt": "2026-12-08T00:00:00.000Z" },
  "result": { }
}
```

| Categoría | Endpoint | Descripción |
|-----------|----------|-------------|
| YouTube | `GET /api/download/youtube/info?url=` | Metadatos del video y **formatos disponibles** (audio y video), cada uno con su enlace de descarga |
| YouTube | `GET /api/download/ytmp3?url=` | Audio **MP3** (128 kbps). Devuelve `download_url` |
| YouTube | `GET /api/download/ytmp4?url=&quality=` | Video **MP4** con audio, de 144p a 2160p (por defecto 720p) |
| TikTok | `GET /api/download/tiktok?url=` | Scraper directo de tiktok.com (respaldo tikwm si TikTok bloquea la IP): sin marca de agua, HD, audio y fotos de carrusel |
| TikTok | `GET /api/search/tiktok?q=&count=` | Búsqueda en TikTok (firmada + respaldo tikwm); desde IP de datacenter necesita `TIKTOK_COOKIE` o `TIKTOK_PROXY_URL` |
| Facebook | `GET /api/download/facebook?url=` | Video público de Facebook o Reel en MP4, con enlace HD y SD |
| Brat | `GET /api/brat?text=` | Imagen PNG 1000×1000, fondo blanco y texto negro |
| Brat | `GET /api/bratvideo?text=` | Video MP4 de 3 segundos con el mismo estilo brat |
| Pinterest | `GET /api/download/pinterest?url=` | Imagen original o video MP4 |
| Pinterest | `GET /api/search/pinterest?q=&count=` | Búsqueda de pins |
| Spotify | `GET /api/download/spotify?url=` | MP3 + portada (catálogo libre emparejado) |
| Spotify | `GET /api/search/spotify?q=` | Búsqueda de pistas descargables |
| Música | `GET /api/music/playlist` | Playlist de reggaetón del reproductor |
| Música | `GET /api/music/trending?genre=Reggaeton` | Tendencias |
| Música | `GET /api/music/search?q=` | Canserbero, Neutro Shorty, Hades 66, Yan Block… |
| Sistema | `GET /api/health`, `/api/leaderboard`, `/api/catalog` | Estado, top 5 y documentación |

Ejemplos:

```bash
# MP3
curl -s "http://localhost:3000/api/download/ytmp3?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ&apikey=TU_KEY"
curl -s "http://localhost:3000/api/download/youtube/info?url=https://youtu.be/dQw4w9WgXcQ&apikey=TU_KEY"
curl -s "http://localhost:3000/api/download/ytmp4?url=https://youtu.be/dQw4w9WgXcQ&quality=1080&apikey=TU_KEY"

# TikTok sin marca de agua
curl -s "http://localhost:3000/api/download/tiktok?url=https://www.tiktok.com/@scout2015/video/6718335390845095173&apikey=TU_KEY"

# Ranking
curl -s "http://localhost:3000/api/leaderboard"
```

En el panel, cada endpoint tiene **Copiar comando**, **Copiar URL** y **Probar ahora** (ejecuta la llamada real
y muestra el JSON o el enlace de descarga).

---

## 5. Planes y precios

| Plan | Coins | Solicitudes por endpoint/día | API key | Duración |
|------|-------|------------------------------|---------|----------|
| Free | 0 | 100 | 1 cambio | ∞ |
| **Premium** | **500** | **1500** | ilimitado | 30 días |
| Pro | 1500 | 3500 | ilimitado | 30 días |
| Super Pro | 3000 | 8000 | ilimitado | 30 días |

Paquetes de coins: **500 = $3**, **1200 = $6**, **3000 = $13** (mejor valor), **7000 = $28** (reseller).

**Justificación de precios:** cada solicitud consume ancho de banda del proxy de descargas, CPU de ffmpeg
para convertir MP3, y llamadas a los scrapers (que requieren proxies cuando los servicios bloquean).
Con 500 coins se activa Premium 30 días; los paquetes grandes reducen el costo por consulta y están pensados
para bots/revendedores.

---

## 6. Frontend

- Login/registro con **fondo animado**: una `W` gigante que flota y las palabras **API WILKER** en movimiento.
- Paleta **neón verde/azul**, tarjetas de cristal y grid animado.
- Panel con cuota por endpoint, API key con mostrar/copiar, top 5 y canal de WhatsApp.
- Endpoints por categorías con copiar/probar.
- Tienda de coins y planes (con saldo de coins).
- Perfil: **foto desde la galería**, nombre, cambio de API key, **cambio de contraseña cada 24 horas** y
  botones **Ver/Ocultar** en todos los campos de contraseña (login, registro y perfil).
- Panel admin solo para el owner: lista de usuarios con su contraseña visible y botón para cambiarla.
- **Reproductor flotante** de reggaetón (catálogo libre de Audius) con lista, progreso y ecualizador animado.

---

## 7. Notas técnicas y límites reales

- **YouTube**: scraper propio sobre la API de SaveTube (`src/scrapers/savetube.js`), que hace la conversión
  en su infraestructura y por eso funciona desde IPs de datacenter como Render; no usa `yt-dlp` ni ffmpeg.
  Cadena de respaldo: SaveTube → GenDownload (`src/scrapers/gendownload.js`, API pública sin clave que
  convierte en sus servidores y cubre los videos que SaveTube no puede procesar) → y2mate.gs → servicio
  externo (`EXTERNAL_DOWNLOAD_API_KEY`). La búsqueda
  usa instancias Piped. `ytinfo` devuelve solo las calidades que el video tiene realmente y, si se pide una
  que no existe, `quality` en la respuesta indica la que se entrego. Si todo falla, el endpoint responde
  con el error y **no descuenta cuota**.
- **TikTok**: la descarga lee el HTML público del video y, si TikTok responde con su página de bloqueo
  (WAF) o sin datos, reintenta con el respaldo público `tikwm.com/api` (sin clave). La búsqueda usa el
  endpoint web firmado (X-Dynosaur/X-Gnarly/X-Bogus) y luego el respaldo `tikwm.com/api/feed/search`.
  TikTok devuelve **cuerpo vacío** en sus APIs (`recommend`, `search`, `challenge`, `item/detail`) cuando
  la IP es de datacenter, aunque el HTML del video sí carga. En ese caso hay que definir
  `TIKTOK_COOKIE` con las cookies de una sesión iniciada (gratis) o `TIKTOK_PROXY_URL` con un proxy
  HTTP(S) residencial. Probado y descartado: **Tor no sirve** para TikTok (sus salidas reciben la página
  WAF y la API sigue vacía).
- **Facebook**: resuelve el enlace (`watch`, `reel`, `videos`, `share/v`, `share/r`) hasta el ID del
  video y lee `hd_src`/`sd_src` (MP4 de fbcdn) de los reproductores públicos `plugins/video.php` y
  `video/embed`, sin API de terceros. Los enlaces `/share/` se abren con cabeceras de móvil porque
  Facebook responde error 400 al agente de escritorio. Verifica que el MP4 responda antes de devolverlo.
  Funciona con videos y Reels públicos; para contenido con inicio de sesión puedes definir
  `FACEBOOK_COOKIE`. Los enlaces `fb.watch` pueden pedir sesión según la IP del servidor.
- **Pinterest**: usa la API interna de Pinterest con cookie + CSRF (búsqueda y pins). Si Pinterest cambia
  el esquema, hay respaldo por HTML y oEmbed.
- **Spotify**: no se distribuye audio protegido por DRM; se entrega la versión del catálogo libre
  (Audius) emparejada por título y artista, más la portada.
- **Música**: catálogo libre de Audius (reggaetón/rap) transmitido por el proxy `/api/music/stream/:id`.

## 8. Licencia

MIT — © DvWilkerOFC
