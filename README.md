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
| `FIREBASE_SERVICE_ACCOUNT` | JSON de la cuenta de servicio de Firebase, o su base64 |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | Alternativa separada a la variable anterior |
| `FIREBASE_COLLECTION` | Colección de Firestore (default `api_wilker`) |
| `FIREBASE_DOC` | Documento de Firestore (default `state`) |

Los datos se guardan en `data/db.json` (usuarios, sesiones, cuotas) y las fotos en `public/avatars/`.
Si Firestore está configurado, el archivo local queda como caché y el estado también se sincroniza en la nube.

### Base de datos en Firebase Firestore (para Render free)

Render free borra el disco al reiniciar. Firestore conserva usuarios, sesiones, API keys, coins, planes y
contraseñas cifradas. La sincronización se hace con la **cuenta de servicio**, no con la API key web.

1. Entra a [console.firebase.google.com](https://console.firebase.google.com/) y crea un proyecto.
2. En **Build → Firestore Database**, pulsa **Create database**, elige modo producción y una región.
3. En **Project settings (⚙) → Service accounts**, pulsa **Generate new private key**. Se descarga un JSON.
4. En Render, abre tu servicio → **Environment** y agrega `FIREBASE_SERVICE_ACCOUNT` con el JSON completo.
   Si el panel no acepta saltos de línea, conviértelo a base64 y pega ese texto:

   ```bash
   # Linux/macOS
   base64 -w0 service-account.json
   # Windows PowerShell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json"))
   ```

   También puedes usar las variables separadas `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` y
   `FIREBASE_PRIVATE_KEY` (en `FIREBASE_PRIVATE_KEY` reemplaza los saltos de línea por `\n`).
5. Guarda los cambios y redeploy. En `/api/health` debe aparecer `"firebase": true` y en Firestore verás
   el documento `api_wilker/state`.

El plan **Spark (gratis)** de Firebase incluye Firestore. No uses la “API key” que aparece en la
configuración web: esa es pública y no sirve para que el servidor escriba. La cuenta de servicio es la
que da permisos de administrador.

**Fotos de perfil:** siguen guardándose en `public/avatars/`, que es disco local. La base de datos y las
cuentas ya no se pierden con Render, pero si quieres conservar también las fotos hay que moverlas a
Firebase Storage.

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
| YouTube | `GET /api/download/ytmp3?url=` | Audio **MP3 192 kbps** (ffmpeg). Devuelve `download_url` propio |
| YouTube | `GET /api/download/ytmp4?url=` | Video **MP4** con audio |
| TikTok | `GET /api/download/tiktok?url=` | Scraper directo de tiktok.com: sin marca de agua, HD, audio y fotos de carrusel |
| TikTok | `GET /api/search/tiktok?q=&count=` | Búsqueda directa en TikTok (firmada; requiere IP residencial/proxy o cookie si TikTok bloquea) |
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

- **YouTube**: usa `@distube/ytdl-core` y respaldo en instancias Piped (necesario cuando YouTube marca
  la IP del servidor como bot). Si ambos fallan, el endpoint responde con el error y **no descuenta cuota**.
- **TikTok**: scraper directo de `tiktok.com`, sin tikwm ni proveedores externos. La descarga lee el HTML
  público del video. La búsqueda usa el endpoint web firmado (X-Dynosaur/X-Gnarly/X-Bogus). Si TikTok
  devuelve una respuesta vacía desde una IP de datacenter, define `TIKTOK_PROXY_URL` con un proxy
  residencial o `TIKTOK_COOKIE` con las cookies de una sesión de TikTok.
- **Facebook**: usa el reproductor `video/embed` público de Facebook, que expone `hd_src` y `sd_src`
  (MP4 de fbcdn) sin API de terceros. Funciona con videos y Reels públicos; para contenido con inicio de
  sesión puedes definir `FACEBOOK_COOKIE`.
- **Pinterest**: usa la API interna de Pinterest con cookie + CSRF (búsqueda y pins). Si Pinterest cambia
  el esquema, hay respaldo por HTML y oEmbed.
- **Spotify**: no se distribuye audio protegido por DRM; se entrega la versión del catálogo libre
  (Audius) emparejada por título y artista, más la portada.
- **Música**: catálogo libre de Audius (reggaetón/rap) transmitido por el proxy `/api/music/stream/:id`.

## 8. Licencia

MIT — © DvWilkerOFC
