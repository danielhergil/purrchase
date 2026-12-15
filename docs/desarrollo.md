# Desarrollo

Requisitos: Node 22.16 o posterior, Git Bash (en Windows) y openssl, que viene con Git for Windows.

```bash
npm install
npm test          # genera certificados falsos (test/fixtures/) y ejecuta las 115 pruebas
npm run typecheck # tsc, sin generar archivos
npm run dev       # aplica las migraciones al D1 local y arranca wrangler dev
```

## Notas de TypeScript
- Los tests ejecutan el TypeScript directamente con `node --experimental-strip-types`, sin compilar.
- Para que eso funcione:
  - Los imports llevan la extensión `.ts`.
  - Las fechas firmadas de las pruebas van siempre de ahora hacia adelante, porque los certificados de prueba solo valen desde el momento en que se generan.
  - Los tipos se importan con `import type`.
  - No se usan `enum`, `namespace` ni parameter properties.
- El `tsconfig.json` tiene activadas las opciones que detectan esos errores.
- `test/fixtures/` se genera solo con `test/gen-fixtures.sh` y está en `.gitignore`: son claves privadas de usar y tirar.
- `.gitattributes` obliga a usar saltos de línea LF en los `.sh`; con CRLF, bash falla en Windows.

## Pruebas
Qué cubre cada archivo y cómo están hechas las simulaciones: [pruebas](pruebas.md).

## Arrancar el servidor

| Modo | Cómo |
|---|---|
| Workers en local | `npm run dev`. Lee `ADMIN_TOKEN` de `.dev.vars`, que está en `.gitignore`. |
| Node (autoalojado) | `ADMIN_TOKEN=… DATABASE_PATH=data/subs.db PORT=8080 npm start`. Por defecto escucha en 127.0.0.1. |
| Docker | `docker build -t subs-server .` y después `docker run -p 8080:8080 -v subs-data:/data -e ADMIN_TOKEN=… subs-server`. El HTTPS lo pone un proxy delante: Caddy, nginx o Traefik. |

- `WEBHOOK_ALLOW_INSECURE=1`: solo para desarrollo; deja enviar webhooks a `http` y a servidores locales.
- `CREDENTIALS_KEY`: 32 bytes en base64url. Cifra las credenciales de las tiendas; sin ella no se pueden subir, y si se pierde hay que volver a subirlas. Se genera con el mismo comando que el `ADMIN_TOKEN`.
- El `ADMIN_TOKEN` tiene que tener al menos 32 caracteres. Para generar uno: `node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))'`.
- Imagen probada el 11 de diciembre de 2026: los datos persisten en el volumen tras reiniciar y no se vuelven a aplicar las migraciones.

## Panel

Está en `dashboard/`, con su propio `package.json`: React, Vite, Tailwind, ECharts y lucide-react. Las tablas son HTML con orden y paginación propios (unas líneas): TanStack Table se quitó en el rediseño. El servidor no depende de él.

```bash
npm run build:panel            # instala y compila → dashboard/dist/panel
npm run check                  # tipos del servidor, pruebas y tipos del panel
npm run demo                   # (tras build:panel) datos inventados (10 meses) en data/demo.db y panel en :8090; la clave queda en data/demo-key.txt
cd dashboard && npm run dev    # Vite con recarga; reenvía /v1 a wrangler dev (127.0.0.1:8787)
```

- **Dónde se sirve:** en `/panel/`, con el mismo origen que la API, así que no hace falta CORS. La navegación usa `#/…` y no necesita reescrituras en el servidor.
  - **Cloudflare:** `assets` en `wrangler.jsonc` sirve `dashboard/dist` gratis, sin ejecutar el Worker. Las rutas que no son archivos (la API) llegan al Worker. Las cabeceras salen de `dashboard/dist/_headers`, que genera `vite.config.ts`.
  - **Node:** `src/node.ts` sirve `dashboard/dist/panel` con las mismas cabeceras (`PANEL_HEADERS`) y nunca sirve nada fuera de esa carpeta.
  - **Docker:** compila el panel en una etapa aparte y solo copia `dist`.
- **Acceso:** con la clave secreta (`sk_`) de cada app; se pueden añadir varias y cambiar entre ellas o ver "Todas las apps" (ver [arquitectura del panel](panel/arquitectura.md#varias-apps-en-el-mismo-panel)).
  - Se guarda solo en `sessionStorage` y se borra al cerrar la pestaña o pulsar "Salir". Se rechaza la clave pública.
  - El token de administración nunca entra en el panel.
- **Seguridad:** como la clave vive en el navegador, el panel lleva una CSP estricta: sin scripts ni estilos en línea y solo conexiones al mismo origen. Además, `frame-ancestors 'none'`, `nosniff` y `no-referrer`.
  - Todo se muestra como texto, nunca como HTML: no se usa `dangerouslySetInnerHTML`.
  - Las acciones que pueden cortar accesos o romper una integración piden una segunda confirmación en la propia página: quitar un producto, borrar una clave y cambiar o quitar el webhook. No se usa `window.confirm`.
  - Los segmentos de las rutas se codifican con `encodeURIComponent`.
  - Los `app_user_id` los controla el usuario final, así que se tratan como texto hostil.
- **Comprobado (11/12/2026):** en workerd y en Docker se sirven la CSP y las cabeceras, `_headers` no se sirve como archivo y la API sigue respondiendo. En Chrome, con la CSP activa:
  - se entra, y se navega por resumen, clientes, ficha, eventos, cobros, productos y ajustes (rediseño incluido);
  - la consola no muestra violaciones de la CSP;
  - un `app_user_id` con `<img onerror>` y un `<script>` en un aviso guardado se muestran como texto.
- **Gráficas (ECharts):**
  - El Resumen tiene MRR, suscripciones con acceso (real y estimada), mapa de la base, actividad diaria, calendario de renovaciones, clientes en riesgo y retención por mes de alta.
  - Filtros de tienda, producto, estado y entorno en la URL. Al pulsar el mapa se filtra todo.
  - Ctrl+K busca pantallas y clientes. Cada cliente tiene su línea de vida.
  - ECharts se carga solo en el Resumen, en un archivo aparte (unos 220 KB comprimidos).
  - Las ventanas de detalle se dibujan en el lienzo (`renderMode: "richText"`): no meten HTML de los datos ni chocan con la CSP.
  - Diseño según `docs/codex/designs` (pantallas 1–8). Paleta en [marca y diseño](marca-y-diseno.md). Cada tienda tiene siempre su color.
  - Tendencias (líneas pequeñas y «vs. hace 30 días») de la foto diaria: solo en producción y sin filtros, y sin flecha si no hay foto de hace 30 días.
  - Las cuentas del navegador (`viz.ts`) agrupan, pero el estado y el acceso vienen del servidor. `mrr()` repite la regla de `computeMetrics`: si cambia una, hay que cambiar la otra.
- **Pendiente:**
  - Tremor: las tarjetas siguen con Tailwind sin más; no hace falta.
  - Actualización en directo, exportar gráficas y salud de los webhooks por horas.
  - Logros, paywall y comisiones: aplazados.

## Comprobaciones en Workers

Antes de cualquier `npx wrangler dev …` o `wrangler deploy` hay que ejecutar `npm run build:panel`, porque `assets.directory` tiene que existir. `npm run dev` ya lo hace.

El 11 de diciembre de 2026, con `wrangler dev` y D1 local:
- **Rutas probadas:** alta de app, producto, credenciales de Google cifradas y rechazos del push.
- **Camino hacia Google:** se mandó un aviso de suscripción con una cuenta de servicio falsa y Google respondió `invalid_grant: account not found`. Eso prueba que dentro de workerd funcionan:
  - el descifrado de credenciales,
  - la importación de la clave RSA,
  - la firma RS256,
  - el formato de la petición OAuth.

  El servidor respondió 500, para que Pub/Sub reintente, como está previsto.
- **Reconciliación de Apple:** se subió un .p8 falso y se lanzaron la reconciliación manual y el cron (`wrangler dev --test-scheduled` y `/__scheduled`). Apple respondió `401` y quedó registrado como `last_error`. La firma ES256 está probada contra la clave pública en `test/reconcile.test.ts`.

- **Exportación y ETag:** comprobados en workerd. La exportación pagina por `rowid`, y una consulta repetida con `If-None-Match` responde 304.

## Dar de alta una app

```bash
# 1. Operador: crear la app (guarda las claves; no se vuelven a mostrar)
curl -X POST $URL/v1/admin/apps -H "authorization: Bearer $ADMIN_TOKEN" \
  -d '{"name":"Mi app","apple_bundle_id":"com.miempresa.app"}'
# 2. Con la sk_: qué producto da qué acceso
curl -X PUT $URL/v1/products/app_store/pro_mensual -H "authorization: Bearer $SK" -d '{"entitlements":["pro"]}'
# 3. Apple: en App Store Connect, URL de notificaciones V2: $URL/v1/apple/<app.id>/notifications
# 3b. Google: package name, cuenta de servicio y producto
curl -X PATCH $URL/v1/app -H "authorization: Bearer $SK" -d '{"google_package_name":"com.miempresa.app"}'
curl -X PUT $URL/v1/credentials/google_play -H "authorization: Bearer $SK" --data-binary @service-account.json
curl -X PUT $URL/v1/products/google_play/pro_mensual -H "authorization: Bearer $SK" -d '{"entitlements":["pro"]}'
#     En Google Cloud: tema Pub/Sub de RTDN y suscripción push a $URL + google_push_path
#     En Play Console (notificaciones en tiempo real): activa también las de productos de compra única,
#     o los pagos únicos no llegan nunca (no hay otra vía para descubrirlos)
# 4. La app consulta con la pk_: GET $URL/v1/customers/<appAccountToken>
```

## Despliegue (hecho el 11/12/2026, plan gratuito)

Primero `npm run build:panel`.
1. `npx wrangler d1 create subs-dev` y copiar el `database_id` en una copia local `wrangler.local.jsonc` (ignorada por git; `wrangler.jsonc` lleva un marcador). Despliega con `-c wrangler.local.jsonc`.
2. `npx wrangler d1 migrations apply subs-dev --remote`.
3. `npx wrangler secret put ADMIN_TOKEN` y `npx wrangler secret put CREDENTIALS_KEY`.
4. `npx wrangler deploy`. El nombre del worker es neutro (`subs-api-dev`) hasta que se confirme la marca.

## Reglas del repositorio
- `.env` contiene la clave de MuAPI y nunca se sube al repo.
- El trabajo va en ramas; la rama principal es `main`. No se hace push sin pedirlo.
