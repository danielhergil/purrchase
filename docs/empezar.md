# Empezar: de cero a tu primera compra de sandbox

> English: [en/getting-started.md](en/getting-started.md)

Para quien autoaloja Purrchase y no conoce el proyecto. Si eres un agente de código, haz lo de "tú" y pide a la persona lo marcado como **persona**. Tiempo: unos 15 minutos hasta tener el servidor y la app creada; las tiendas llevan lo que lleven sus consolas.

Necesitas Node 22.12 o posterior (o Docker) y una URL pública con HTTPS cuando quieras recibir los avisos de Apple y Google (un proxy como Caddy delante; para probar en local no hace falta).

## 1. Levantar el servidor

```sh
git clone https://github.com/<owner>/purrchase && cd purrchase   # si ya tienes el repositorio, solo entra en la carpeta
node scripts/init.mjs            # crea .env con ADMIN_TOKEN y CREDENTIALS_KEY nuevos
```

Guarda una copia de `.env`: sin `CREDENTIALS_KEY` no se pueden descifrar las credenciales de las tiendas guardadas, y quien tenga `ADMIN_TOKEN` puede crear apps.

Con Docker:

```sh
docker compose up -d --build     # sirve en http://localhost:8080
```

Sin Docker:

```sh
npm install && npm run build:panel
node --env-file=.env --experimental-strip-types --no-warnings src/node.ts
```

El servidor queda en primer plano (se para con Ctrl+C; para dejarlo en segundo plano usa Docker o un gestor como systemd o pm2). Escucha en `127.0.0.1:8080`; cámbialo con las variables `HOST` y `PORT` (en Docker ya escucha en todas las interfaces).

Comprobación (desde otra terminal): `curl http://localhost:8080/v1/check` responde `401` (pide una clave), y `http://localhost:8080/panel/` muestra la pantalla de entrada.

Para Cloudflare Workers en vez de Docker: [servidor/ejecucion.md](servidor/ejecucion.md).

## 2. Crear tu app

```sh
node scripts/new-app.mjs "Mi app" com.tuempresa.app     # bundle id de iOS (opcional)
```

Con el servidor en marcha, el script lee `ADMIN_TOKEN` de `.env` y usa `http://localhost:8080` por defecto. Imprime tres líneas:

```
app:  app_…
pk_:  pk_…   (va dentro de tu app)
sk_:  sk_…   (secreta: gestionar y entrar al panel)
```

Copia lo que va **después** de la etiqueta (`pk_:` y `sk_:` son etiquetas; la clave empieza en el segundo `pk_`/`sk_`). **No se vuelven a mostrar**: guárdalas en tu gestor de secretos, nunca en el repositorio de la app ni en el código. Con otro servidor: `node scripts/new-app.mjs "Mi app" com.tuempresa.app https://tu-servidor`.

## 3. Decir qué se vende

El bundle id que pasaste en el paso 2 ya está guardado; este paso añade el paquete de Android (o el bundle id, si no lo pasaste) y enlaza los productos.

En bash (Git Bash, macOS, Linux):

```sh
export B=http://localhost:8080 SK=sk_…        # tu sk_
curl -X PATCH $B/v1/app -H "Authorization: Bearer $SK" -H "content-type: application/json" \
  -d '{"apple_bundle_id":"com.tuempresa.app","google_package_name":"com.tuempresa.app"}'
curl -X PUT $B/v1/products/app_store/pro_monthly -H "Authorization: Bearer $SK" -H "content-type: application/json" -d '{"entitlements":["pro"]}'
curl -X PUT $B/v1/products/google_play/pro_monthly -H "Authorization: Bearer $SK" -H "content-type: application/json" -d '{"entitlements":["pro"]}'
```

En PowerShell: `$env:B="http://localhost:8080"; $env:SK="sk_…"` y `curl.exe` en vez de `curl` (el `curl` de PowerShell es otro comando); o usa Git Bash.

El producto es el identificador que creas en cada tienda y **debe coincidir letra por letra** con el de App Store Connect y Play Console (si no coincide, la compra llega pero no concede el acceso); el acceso (`pro`) es lo que consultará tu app. Un acceso puede venir de varios productos.

## 4. Las tiendas (persona)

Solo una persona con las cuentas puede hacerlo. Cada guía lo detalla con comprobaciones:

- **Apple:** [ios-mac/README.md](ios-mac/README.md), sección 5. Resumen: App ID, app y suscripción en App Store Connect, probador de sandbox, la clave .p8 de "In-App Purchase" subida en el panel (Ajustes) con su Key ID e Issuer ID, y la URL de avisos que da `GET /v1/check` en `app_store.notifications`.
- **Google:** [servidor/google.md](servidor/google.md) y [recetas/conectar-android.md](recetas/conectar-android.md). Resumen: suscripción y plan base activos en Play Console, tu cuenta como probador de licencias, una cuenta de servicio de Google Cloud invitada en Play Console y su JSON subido en el panel. Los avisos en tiempo real (Pub/Sub) son opcionales: sin ellos el servidor se entera con hasta una hora de retraso.

Mientras tanto, mira qué falta:

```sh
curl -s -H "Authorization: Bearer $SK" $B/v1/check
```

Cada punto sale `ok`, `missing` o `recommended`, con la llamada o el paso exacto en `fix`. `ok: true` en la respuesta significa que **no hay nada `missing`** (nada impide empezar); no que esté todo hecho: lo `recommended` (credenciales de las tiendas, avisos, primera compra) son pasos que quedan. Para ver la URL de avisos correcta, llama a `/v1/check` por la URL pública (la que usará Apple), no por `localhost`: el servidor la compone con la dirección por la que le hablas.

## 5. Tu app

Con la `pk_` y la URL de tu servidor:

- **iOS:** [recetas/conectar-ios.md](recetas/conectar-ios.md) (paquete Swift `PurrchaseKit`).
- **Android:** [recetas/conectar-android.md](recetas/conectar-android.md) (`purrchase-core`).

La API es la misma en las dos: `configure`, `customerInfo().isActive("pro")`, `purchase`, `restorePurchases`.

iOS: añade el paquete Swift por URL, `https://github.com/danielhergil/purrchase-ios`, desde la versión `0.1.0` (Xcode, File, Add Package Dependencies; producto `PurrchaseKit`). Android, mientras no esté en Maven Central: `cd sdk && ./gradlew :purrchase-core:publishToMavenLocal`.

## 6. La prueba

**Persona:** compra en un dispositivo real con una cuenta de pruebas (probador de sandbox en iOS, probador de licencias en Android). Las compras con StoreKit local de Xcode no las firma Apple y el servidor las rechaza.

Después:

```sh
curl -s -H "Authorization: Bearer $SK" $B/v1/check                 # sdk.first_purchase en ok
curl -s -H "Authorization: Bearer $SK" $B/v1/customers/<id de usuario>   # el acceso pro activo
```

En el panel, cambia el selector a **"Pruebas (sandbox)"**: las compras de prueba no salen en Producción.

Has terminado cuando `sdk.first_purchase` está en `ok` (y `ok: true`). Antes de eso, `ok: true` solo dice que nada impide empezar.

## Si algo falla

Todos los errores traen `{error, hint}`: lee el `hint`. Los fallos de las tiendas más frecuentes están en las guías de cada una (tablas de fallos). Referencia completa de la API: [api.md](api.md) y [openapi.yaml](openapi.yaml).
