# SoloLatino

## Cadena
TMDB (es-MX / en-US / es-ES + alternative_titles) → slug directo → /buscar → /api/search/suggest
→ ficha → servidores → extractor.

## Servidores
- `data-resolved-url` presente: se usa tal cual (no se llama al API).
- Solo `data-player-token`: `GET /sanctum/csrf-cookie`, luego
  `POST /api/player-url {t}` con `X-XSRF-TOKEN` (cookie, decodeURIComponent) o
  `X-CSRF-TOKEN` (meta) y `X-SL-Render = sha256(t:minuto_servidor:salt)[0..16]`.
  El minuto sale del header `Date` del servidor, no del reloj local.

## Extractores
- `player.pelisserieshoy.com`: `_t` + `_qk` → `/s.php` (`a:click`, `a:1`, `a:2`) → m3u8/mp4.
- `embed69.org`: payload `F7` (AES-128-CBC, clave `sha256(ct+salt)`, IV de 16 bytes) → source/file;
  si no hay payload, iframes filtrados.
- Resto: iframes filtrados; los hosts de publicidad se descartan.

## Depuración
Cada etapa loguea bajo el prefijo `[sololatino]`. Los 404 de `/api/player-url` son sesión
CSRF faltante, no bloqueo.
