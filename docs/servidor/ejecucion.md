# Ejecución: Node, Docker y Cloudflare Workers

El servidor es una única aplicación Hono creada por `createApp(options)` (`src/app.ts`), que no sabe dónde corre. Dos puntos de entrada la envuelven:

| Entrada | Base de datos | Panel | Tareas periódicas |
|---|---|---|---|
| `src/node.ts` (autoalojado, Docker) | SQLite con `node:sqlite` | `node:http` sirve `dashboard/dist/panel` | `setInterval` cada `RECONCILE_INTERVAL_MINUTES` |
| `src/worker.ts` (Cloudflare) | D1 | `assets` de Workers (sin ejecutar el Worker) | Cron Trigger `17 * * * *` |

## `createApp(options)`

| Opción | Uso |
|---|---|
| `db` | Implementación de `Db` (`src/db.ts`): un subconjunto de la API de D1 (`prepare`, `bind`, `first`, `all`, `run`, `batch`). D1 la cumple tal cual; `sqliteDb()` adapta `node:sqlite` envolviendo `batch` en `BEGIN/COMMIT`. |
| `apple` | Raíz de confianza (`certs/AppleRootCA-G3.cer`). Las pruebas pasan una raíz falsa. |
| `adminToken` | Token del operador. |
| `credentialsKey` | Clave del vault. |
| `fetch` | Inyectable: las pruebas simulan Apple, Google y los receptores de webhooks. |
| `now` | Reloj inyectable para las pruebas. |
| `reconcileBudget` | Presupuesto por app y ejecución (50 por defecto). |
| `webhookAllowInsecure` | Permite webhooks a `http` y hosts locales. |

Además de `fetch`, la app expone `reconcileAll()`, que es lo que llaman el cron y el temporizador (ver [eventos y métricas](eventos-y-metricas.md#tareas-del-cron-reconcileall)).

**Regla:** nunca se leen los metadatos de `run()`, porque D1 y `node:sqlite` los devuelven distinto.

## Node (autoalojado)

```bash
node --experimental-strip-types src/node.ts   # o: npm start
```

TypeScript se ejecuta sin compilar (`--experimental-strip-types`): los imports llevan `.ts` y no se usan `enum` ni `namespace`.

| Variable | Por defecto | Uso |
|---|---|---|
| `PORT` | 8080 | Puerto |
| `HOST` | 127.0.0.1 | Interfaz (en Docker, 0.0.0.0) |
| `DATABASE_PATH` | `data/subs.db` | Archivo SQLite (se crea la carpeta) |
| `ADMIN_TOKEN` | — | Token del operador, mínimo 32 caracteres; sin él, `/v1/admin` está apagado |
| `CREDENTIALS_KEY` | — | 32 bytes base64url; sin ella no se pueden guardar credenciales ni webhooks |
| `RECONCILE_INTERVAL_MINUTES` | 60 | 0 = sin tareas periódicas (y sin reintentos automáticos de webhooks) |
| `WEBHOOK_ALLOW_INSECURE` | — | `1` solo en desarrollo |

Al arrancar:
1. Abre SQLite con `journal_mode = WAL`, `busy_timeout = 5000` y `foreign_keys = ON`.
2. Aplica las migraciones pendientes.
3. Sirve:
   - `/panel` → redirección a `/panel/`;
   - `/panel/*` → archivos del panel con las cabeceras de seguridad (solo GET/HEAD, nada fuera de la carpeta);
   - el resto → la API, con un límite de 1 MB por cuerpo.

Para generar un secreto: `node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))'`.

## Docker

`Dockerfile` en dos etapas:
1. Compila el panel (`dashboard`) en una imagen aparte y solo copia `dist`.
2. Imagen final `node:22.16-alpine` con `src`, `migrations`, `certs` y el panel; dependencias de producción (`hono`); usuario `node` sin root; datos en el volumen `/data`.

```bash
docker build -t subs-server .
docker run -p 8080:8080 -v subs-data:/data -e ADMIN_TOKEN=… -e CREDENTIALS_KEY=… subs-server
```

El HTTPS lo pone un proxy delante (Caddy, nginx, Traefik). Imagen de unos 233 MB. Comprobado el 11/12/2026: los datos persisten al reiniciar, y el panel, las fuentes, las gráficas y las imágenes responden 200.

## Cloudflare Workers

`wrangler.jsonc`:
- `name: "subs-api-dev"` (nombre neutro hasta que se revise la marca).
- `compatibility_flags: ["nodejs_compat"]`: `node:crypto` (X509) y `node:buffer`.
- `rules`: los `.cer` se empaquetan como datos (`certs/AppleRootCA-G3.cer`).
- `assets: dashboard/dist`: los archivos del panel se sirven gratis sin ejecutar el Worker; lo demás cae en la API. Las cabeceras de seguridad salen de `dist/_headers`.
- `d1_databases`: binding `DB` (de momento `database_id: local-only`).
- `triggers.crons: ["17 * * * *"]`.

Secretos: `ADMIN_TOKEN` y `CREDENTIALS_KEY` en `.dev.vars` en local, y `wrangler secret put` al desplegar. Variables opcionales: `RECONCILE_BUDGET`, `WEBHOOK_ALLOW_INSECURE`.

**Estado (11/12/2026):** desplegado en el plan gratuito en `https://subs-api-dev.<tu-cuenta>.workers.dev` (el subdominio `workers.dev` sale del nombre de la cuenta y se puede cambiar en el panel de Cloudflare).
- Base D1 `subs-dev` (región WEUR) con las 12 migraciones (la última, `0012_sdk_purchase.sql`, aplicada el 14/12/2026), `RECONCILE_BUDGET = 5` en `wrangler.jsonc` y los secretos `ADMIN_TOKEN` y `CREDENTIALS_KEY` subidos con `wrangler secret put`.
- Los valores de los secretos y la clave `sk_` de la app viven solo en `data/` (fuera de git): **hay que guardar `data/cloud.env` a salvo**, porque sin `CREDENTIALS_KEY` las credenciales guardadas no se pueden descifrar.
- Para actualizar: `npm run build:panel && npx wrangler deploy`. Las migraciones nuevas, con `npx wrangler d1 migrations apply subs-dev --remote`.
- Comprobado tras el despliegue: panel y `theme.js` con CSP, la URL de avisos de Apple rechaza lo no firmado con 400, y la API responde con la clave de la app.
- Comprobado el 14/12/2026 con la app de pruebas: los avisos de Apple de sandbox llegan (compra y renovaciones) y la revisión lee el historial de sandbox. Pendiente: un aviso real de Apple en producción y confirmar que el cron horario ejecuta la revisión sin llamarla a mano.
- Desplegar desde un Mac o Linux: `npx wrangler login` (lo autoriza la persona en el navegador) y Node 22.12 o posterior, que wrangler exige.

**Límites del plan gratuito** que condicionan el diseño:
- **CPU por invocación:** unos 10 ms. Por eso hay que bajar `RECONCILE_BUDGET` a unos 5.
- **Peticiones salientes por invocación:** cada consulta a Google o Apple es una.
- El cron procesa todas las apps en una sola invocación. La mejora prevista es repartirlas con Cloudflare Queues (plan de pago).

## Entorno de pruebas local con datos reales

Para probar con una app real sin tocar RevenueCat:
- Hay un servidor Node con `data/piloto.env`, que guarda secretos aleatorios, la base `data/piloto.db` y el puerto 8095.
- Las claves `sk_` de cada app están en `data/piloto-key*.txt`.

Todo está en `data/`, que no se sube a git. Ver [desarrollo](../desarrollo.md).
