# ventas_boxer - notas operativas

## Como corren los servidores (PM2)
- Backend (`boxer-backend`, puerto 8000) y frontend (`boxer-frontend`, puerto 3001) los maneja PM2, no `start-boxer.bat`.
- Reiniciar: `pm2 restart boxer-backend` / `pm2 restart boxer-frontend`. Ver estado: `pm2 list`.
- NO levantar `npm start` ni `uvicorn` a mano mientras PM2 los tenga: el puerto queda ocupado y PM2 entra en bucle de reinicios, abriendo ventanas de consola sin parar ("Something is already running on port 3001").
- `frontend/src/setupProxy.js` (cache `no-store`) solo se lee al arrancar el dev server: hay que reiniciar `boxer-frontend` para que aplique.

## Dominio publico y cache de Cloudflare
- `https://boxer.proyectopd.com.ar` -> tunel de Cloudflare -> `localhost:3001` (dev server de CRA).
- Cloudflare cachea `/static/js/bundle.js`. Un bundle viejo en el borde provoca recargas infinitas (el hot-reload pide un `hot-update.json` con hash viejo -> 404 -> reload). Se detecta con `curl -I https://boxer.proyectopd.com.ar/static/js/bundle.js` (`cf-cache-status: HIT`, `Age` alto) y comparando el hash `__webpack_require__.h` con el de `http://localhost:3001/static/js/bundle.js`.
- Solucion aplicada: `frontend/src/setupProxy.js` manda `Cache-Control: no-store` y reescribe el HTML para cargar `/static/js/bundle.js?v=<timestamp>` (URL siempre nueva, Cloudflare responde `BYPASS`). No tocarlo sin probar por el dominio publico: un error ahi tumba el dev server (`ERR_HTTP_HEADERS_SENT`).
- Si reaparece: purgar la URL en Cloudflare, o una Cache Rule "Bypass cache" para ese hostname.

## Promotive / SpecParts
- `GET /part/list?search=` busca por codigo (ignora espacios/guiones/mayusculas, parcial, OEM y cruces) y por texto; trae la ficha completa. Endpoint propio: `/api/promotive/search/parts`.
- La API limita por minuto (429 con `retry_after`); `PromotiveAPIService.search_parts` reintenta.
- Caché persistente: `backend/promotive_store.py` guarda cada búsqueda y sus fichas en `backend/promotive_cache.db` (SQLite, ignorado por git). Vigencia 60 días (`PROMOTIVE_CACHE_DAYS`); vencida se vuelve a consultar, y si Promotive falla se devuelve lo guardado con `cache.stale=true`. Se guardan también las búsquedas sin resultados. `?refresh=true` fuerza la consulta; estado en `GET /api/promotive/cache/status`. Para vaciarlo basta borrar el archivo con el backend detenido.
- Límite de 50 resultados por búsqueda (`LIMITE_BUSQUEDA` en `PromotiveArticulos.js`). Promotive admite hasta 100 por página (`limit`). Boxer entrega SIEMPRE de a 20 por página: `GET /api/boxer-demo/articulos?limit=50` junta varias páginas en paralelo (reintenta las que vienen vacías y no guarda en caché un resultado incompleto); `hay_mas=true` indica que existen más resultados que los devueltos (la UI muestra "50+").
- El conteo de artículos y stock por referencia (`POST /api/boxer-demo/referencias`) es de Boxer y NO se guarda a largo plazo (el stock cambia): solo 5 min en el backend.
- Los GET por el proxy de CRA (3001) necesitan cabecera `Accept` (los `fetch` del navegador la mandan; `Invoke-WebRequest` no).
