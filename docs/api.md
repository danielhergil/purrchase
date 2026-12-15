# API

*[English version](en/api.md)*

Versión `v1`. Las respuestas son JSON y las fechas van en formato ISO 8601, en UTC.

## `POST /v1/apple/:appId/notifications`

Es la URL que se configura en App Store Connect como destino de las App Store Server Notifications V2, una por app.

**Cuerpo de la petición:** `{ "signedPayload": "<JWS>" }`, tal como lo envía Apple.

| Respuesta | Cuándo |
|---|---|
| `200 {"ok": true}` | La notificación se ha procesado. También en TEST y en tipos que no cambian el estado. |
| `200 {"ok": true, "duplicate": true}` | Ya se había procesado antes. |
| `400` | La firma no es válida, el cuerpo está mal formado o el `bundleId` no es el de la app. |
| `404` | La app no existe. |
| `500` | Fallo interno. Apple reintentará la notificación. |

## Autenticación

| Credencial | Qué permite |
|---|---|
| `ADMIN_TOKEN` (operador) | `/v1/admin/*`: crear y listar apps. Si no está configurado o tiene menos de 32 caracteres, esas rutas responden 404. |
| `sk_…` (secreta de una app) | Gestionar esa app: productos, claves y datos. También leer clientes. |
| `pk_…` (pública, va en la app) | Solo `GET /v1/customers/:id`. Con ella, las rutas de gestión responden 403. |

- Todo va en `Authorization: Bearer …`.
- La app sobre la que se actúa sale siempre de la clave, nunca de la URL ni del cuerpo.
- Si el JSON del cuerpo está mal formado, la respuesta es 400.

## `POST /v1/admin/apps` (operador)

Cuerpo: `{ "name": "Mi app", "apple_bundle_id": "com.miempresa.app" }`. El `apple_bundle_id` es opcional.

Respuesta `201`:

```json
{ "app": { "id": "app_…", "name": "Mi app", "apple_bundle_id": "com.miempresa.app" },
  "keys": { "public": "pk_…", "secret": "sk_…" } }
```

Las claves se muestran solo esta vez; el servidor guarda únicamente su hash.

`GET /v1/admin/apps` lista las apps.

## `GET /v1/app` y `PATCH /v1/app` (sk_)

- **GET** devuelve la app y todos sus productos.
- **PATCH** acepta `{ "name"?: …, "apple_bundle_id"?: …, "google_package_name"?: …, "renewal_margin_hours"?: 0-72, "transfer_policy"?: "transfer" | "keep" }`.
- **GET** incluye `google_push_path` y las credenciales guardadas, pero solo su `label`.

## `PUT /v1/credentials/app_store` (sk_)

- **Cuerpo:** `{ "key_id": "ABC123DEFG", "issuer_id": "<uuid>", "private_key": "<.p8 PEM>" }`. Son los datos de una clave de la App Store Server API que se crea en App Store Connect.
- **Validación:** la clave se importa al subirla, así que una clave que no sea P-256 se rechaza con 400.
- **Cifrado:** se guarda cifrada; el `label` es el `key_id`. Sin `CREDENTIALS_KEY` en el servidor, responde 503.

## `POST /v1/reconcile` (sk_)

Reconcilia ahora las dos tiendas de la app de la clave; es el botón "Reconciliar ahora" del panel. Respuesta:

```json
{ "app_store":   { "recovered": 1, "already_had": 3, "invalid": 0, "refreshed": 4, "complete": true, "error": null },
  "google_play": { "recovered": 1, "refreshed": 4, "voids_seen": 2, "complete": true, "error": null } }
```

- Si a una tienda le falta configuración (`apple_bundle_id` o `google_package_name`, o sus credenciales), esa tienda responde `{ "skipped": "…" }`.
- `refreshed` es cuántas suscripciones cercanas a su expiración se han vuelto a consultar en la tienda (en Apple, con `Get All Subscription Statuses`).
- En Apple, `recovered` suma los avisos recuperados del historial y las suscripciones cuyo acceso ha cambiado al consultar su estado.
- En Google, `recovered` cuenta las suscripciones en las que ha cambiado el acceso (de tenerlo a no tenerlo, o al revés) o que han quedado revocadas. Las ampliaciones de fecha, como las del periodo de gracia, no cuentan.
- `GET /v1/app` incluye `reconcile`: cursor, última ejecución, último error y total recuperado.

## `PUT /v1/credentials/google_play` (sk_)

- **Cuerpo:** el JSON de la cuenta de servicio de Google, tal como se descarga de Google Cloud. Máximo 16 KB.
- **Respuesta:** `{ "store": "google_play", "label": "<client_email>", "google_push_path": "/v1/google/<app>/notifications?token=…" }`.
- **Cifrado:** se guarda cifrado con AES-256-GCM y nunca se devuelve. `GET /v1/app` solo muestra el `label`.
- **Sin clave en el servidor:** si `CREDENTIALS_KEY` no está configurado, responde `503`.

## `POST /v1/google/:appId/notifications?token=…`

Es la URL que se configura como push endpoint de la suscripción Pub/Sub de las Real-time Developer Notifications.

**Cuerpo:** el envoltorio de Pub/Sub, `{ "message": { "messageId", "data": base64(DeveloperNotification) } }`.

**Cómo procesa cada mensaje:**
- **Anulación (`voidedPurchaseNotification`):** vuelve a consultar la compra.
  - Solo la marca como `revoked` si Google la da por terminada (`SUBSCRIPTION_STATE_EXPIRED`).
  - No la revoca si Google la da por activa: el reembolso de una renovación suelta puede dejarla así.
  - Tampoco la revoca en retención de cuenta ni si su expiración acaba de pasar, porque el usuario aún puede recuperar el pago con el mismo token.
  - Una revocación no se deshace con consultas posteriores.
- **Pago único (`oneTimeProductNotification`):**
  - Tipo 1 (comprado): consulta `purchases.products`. Si está comprada (`purchaseState` 0) la guarda con acceso vitalicio (`expires_at: null`) y la confirma si hacía falta. Pendiente o cancelada: no da acceso.
  - Tipo 2 (cancelada) y anulación con `productType` 2: revoca la compra guardada sin volver a consultarla. Si no la conocemos, no hace nada.
  - El consumo no se tiene en cuenta: Google no avisa cuando la app consume una compra. Asocia a un acceso solo productos **no consumibles**.
  - Sin precio: `purchases.products` no lo da.
  - Google solo manda estos avisos si están activadas las notificaciones de productos de compra única en Play Console.
- La notificación solo avisa de que algo cambió, sin el estado. Por eso cada mensaje de suscripción vuelve a consultar `purchases.subscriptionsv2` en Google.
- Si la compra está pendiente de confirmar (`acknowledgementState` PENDING) y todavía da acceso, la confirma (`:acknowledge`) antes de guardar nada. Si no se confirma en 3 días, Google la reembolsa.

**Respuestas:**

| Respuesta | Cuándo |
|---|---|
| `200` | Procesado, duplicado, `packageName` de otra app, notificación de prueba, o Google responde 404/410 para el token. |
| `401` | Falta el `token` o es incorrecto. También antes de subir las credenciales, porque hasta entonces no existe el token. |
| `500` | Fallo pasajero: Google da 5xx o 429, falla la red, o las credenciales no se pueden descifrar (por ejemplo, si cambió `CREDENTIALS_KEY`). Pub/Sub lo reintenta. |

**Estados de Google y cómo se guardan:**

| Estado de Google | Se guarda como |
|---|---|
| ACTIVE | `active` |
| CANCELED | `active` con renovación apagada; el cliente ve `cancelled` hasta la fecha de expiración |
| IN_GRACE_PERIOD | `grace`; Google ya alarga `expiryTime` hasta el final de la gracia |
| ON_HOLD | `billing_retry`; la fecha ya está en el pasado, así que no hay acceso |
| PAUSED | `paused`; sin acceso mientras dure, y se reanuda con el mismo token |
| EXPIRED | `expired`, estado final |
| PENDING | No se guarda |

## `PUT /v1/products/:store/:productId` (sk_)

Cuerpo: `{ "entitlements": ["pro"] }`.
- Sustituye los accesos que da ese producto. Con `[]` se borra el producto.
- El cambio se aplica en la siguiente lectura de cliente.
- `store` admite `app_store` y `google_play`.
- Cada acceso tiene que cumplir `[A-Za-z0-9_.-]{1,64}`; como máximo 20 por producto.

## `POST /v1/keys` y `DELETE /v1/keys` (sk_)

- **POST** con `{ "kind": "pk" | "sk" }` responde `201 { "key": "…" }`.
- **DELETE** con `{ "key": "<clave a borrar>" }` borra esa clave. No se puede borrar la clave con la que se hace la petición; así nunca te quedas fuera.
- **Para rotar una clave:** crea una nueva, despliégala y borra la antigua.

## `GET /v1/customers/:id`

Devuelve los accesos de un cliente. `:id` es el identificador del cliente en tu app, el mismo valor que se pasa como `appAccountToken` al comprar en StoreKit (un UUID).

**Autenticación:** `pk_…` o `sk_…`. Si falta o no es válida, responde `401`.

Si el cliente no tiene compras, responde `200` con los objetos vacíos, no `404`.

```json
{
  "app_user_id": "user-1",
  "entitlements": {
    "pro": { "active": true, "expires_at": "2027-01-09T12:00:00.000Z", "product_id": "pro_monthly", "store": "app_store", "renewal_margin": false }
  },
  "subscriptions": {
    "1000": {
      "product_id": "pro_monthly", "store": "app_store", "status": "active", "active": true,
      "expires_at": "2027-01-09T12:00:00.000Z", "grace_expires_at": null, "auto_renew": true, "environment": "Sandbox",
      "price": { "amount": 9.99, "currency": "EUR" }, "billing_issue": null
    }
  }
}
```

- `entitlements[x].expires_at` es `null` en las compras vitalicias. Si hay periodo de gracia, incluye esos días.
- `subscriptions` usa como clave el `originalTransactionId`.
- `status` puede ser `active`, `cancelled` (sigue con acceso hasta que expire), `grace`, `paused`, `expired`, `revoked`, `replaced` (Google: sustituida por un cambio de plan; el acceso lo da la compra nueva) o `pending_renewal` (ver margen de renovación).
- **Margen de renovación** (`renewal_margin_hours` en `PATCH /v1/app`, de 0 a 72; 0 por defecto, desactivado):
  - Una suscripción con renovación automática y sin problemas de cobro conserva el acceso esas horas tras su expiración mientras llega el aviso de renovación, por ejemplo si la tienda está caída.
  - Mientras dura, `status` es `pending_renewal` y `renewal_margin_until` dice hasta cuándo; fuera del margen vale `null`.
  - No cubre cancelaciones ni cobros fallidos: para eso la tienda tiene su propio periodo de gracia.
  - Da acceso que todavía nadie ha pagado; por eso hay que activarlo a propósito.
  - El webhook `EXPIRATION` espera a que termine el margen.
  - En `entitlements`, `renewal_margin: true` indica que el acceso se debe solo al margen.
  - Al activarlo afecta también a suscripciones caducadas en las últimas horas: alguna puede volver a mostrarse activa aunque ya se envió su `EXPIRATION`. La fuente de verdad sigue siendo `GET /v1/customers/:id`.
- Las compras de pruebas (sandbox) también dan acceso. Se distinguen por el campo `environment`.
- `billing_issue`: si el último cobro falló, trae hasta cuándo conserva el acceso y un enlace para arreglar el pago. Ver [Webhooks y recuperación de cobros](webhooks.md#recuperación-de-cobros-fallidos).

**ETag:** la respuesta lleva `ETag`. Si la petición incluye `If-None-Match` con el mismo valor y nada ha cambiado, responde `304` sin cuerpo.

## `PUT /v1/customers/:id/attributes` (pk_ o sk_) y `GET` (sk_)

Atributos del cliente, con las mismas reglas que RevenueCat: `{ "attributes": { "$email": "a@b.c", "plan": "x", "plan_antiguo": null } }`.

- La app **escribe** con la clave pública y **no puede leer** (la clave va dentro de la app); `GET` exige `sk_`.
- Hasta 50 atributos propios por cliente; clave de hasta 40 caracteres, empieza por letra y solo lleva letras, números, `-` y `_`; valor de hasta 500. `null` o `""` borra.
- Las claves con `$` están reservadas (`$email`, `$displayName`, `$phoneNumber`, `$fcmTokens`, `$apnsTokens`, `$idfa`, `$idfv`, `$gpsAdId`, `$adjustId`, `$appsflyerId`, `$firebaseAppInstanceId`, `$mixpanelDistinctId`, `$campaign`, `$mediaSource`... los mismos nombres que RevenueCat). Una clave `$` desconocida da 400.
- Los identificadores de dispositivo y los datos de atribución conservan el **primer** valor escrito.
- Al iniciar sesión, los atributos de un cliente anónimo pasan a la cuenta; si ambos tienen la misma clave, gana la de la cuenta.
- No guardes datos sensibles ni el estado de la suscripción: cualquiera con la clave pública puede escribir.

## `PUT /v1/subscriptions/:store/:id/owner` (sk_)

`{ "app_user_id": "uid" | null }`: mueve una compra a otro cliente o la desenlaza (`null`). Es la forma de corregir un enlace equivocado. Emite `TRANSFER` con `source: admin`. Responde 404 si la compra no existe.

## `GET /v1/check` (sk_)

¿Está la app bien conectada? Devuelve `{ ok, checks: [{ id, status, fix }] }`. `status` es `ok`, `missing` (hay que arreglarlo; `ok` global es falso) o `recommended` (funciona, pero con menos garantías). `fix` dice qué hacer, con la llamada exacta. Las comprobaciones son: clave de credenciales del servidor, tienda configurada, productos, clave pública, y por tienda: bundle id o paquete, credenciales, y si ya ha llegado alguna notificación; además, el último error de reconciliación y si el SDK ya ha informado de alguna compra (`sdk.first_purchase`; cuenta aunque el aviso de la tienda llegara antes y el SDK recibiera `already_linked`, gracias a `apps.sdk_purchase_at`). Una app de pruebas que nunca se publica deja `reconcile` en `recommended` para siempre (Apple responde 401 en producción); es esperado. Es la señal con la que una persona o un agente sabe que la integración está terminada.

## Errores

Todo error lleva `{ "error": "…", "hint": "…" }`: `error` es estable para código, `hint` dice qué hacer a continuación. Algunos añaden `detail`.

## `POST /v1/identify` (pk_ o sk_)

El `logIn` del SDK: `{ "app_user_id": "uid", "anonymous_id": "$anon_<uuid>" }` (el segundo es opcional).

- Devuelve `account_token`, un UUID estable por cliente que el SDK pone como `appAccountToken` (Apple) y `obfuscatedAccountId` (Google) en cada compra. Así, cuando llega una notificación de la tienda con ese token, el servidor sabe a qué cliente pertenece y no se pisa el enlace.
- Con `anonymous_id`, las compras y los tokens de ese cliente anónimo pasan a `app_user_id` (aquí sí se mueve el cliente anónimo entero). Conocer el UUID aleatorio es la prueba de que se es su dueño. Solo se mueven IDs anónimos: `$anon_<uuid>` y `$RCAnonymousID:<32 hex>` (los de RevenueCat, para clientes importados).
- `created` indica que el cliente no existía.
- IDs válidos: 1 a 100 caracteres, sin `/`, sin los reservados (`null`, `guest`, `undefined`, `0`, `-1`, `[]`...). El prefijo `$` solo vale para los anónimos. Las importaciones con `sk_` no pasan por esta validación.

## `POST /v1/purchases` (pk_ o sk_)

Lo llama el SDK al comprar o restaurar: cuenta qué compra se hizo y de quién. Es la **única** ruta donde una clave pública escribe, y lo que puede escribir lo demuestra la tienda, no quien llama.

```json
{ "store": "app_store", "app_user_id": "uid-de-firebase", "signed_transaction": "<jwsRepresentation de StoreKit 2>" }
{ "store": "google_play", "app_user_id": "uid", "purchase_token": "…", "kind": "subscription | product", "product_id": "solo para product" }
```

- **Apple:** el JWS se verifica contra la cadena de Apple como una notificación. Id, producto y bundle salen del JWS, nunca del cuerpo. Con credenciales de la app se pregunta a Apple (estado de la suscripción o, en pagos únicos, la transacción) y, si Apple no responde, `503` para reintentar; sin credenciales se aplica la transacción del dispositivo. Las compras de Xcode (StoreKit local) no van firmadas por Apple y se rechazan: se prueba con sandbox.
- **Google:** el token se pregunta a Google, que decide. Formato inválido: 400 sin llamar a Google.
- **Quién se queda la compra** (`transfer_policy` de la app, en `PATCH /v1/app`):
  - `transfer` (por defecto): la compra pasa al último cliente que la presenta con la prueba de la tienda, y el anterior pierde el acceso. Pasa **solo esa compra** (tener una compra prueba esa compra, no al cliente): las demás compras y el token de su dueño se quedan donde estaban, y un dueño anónimo siempre la cede. Se emite un webhook `TRANSFER`.
  - `keep`: una compra de otro cliente real responde `409 already_linked` y no se mueve (un dueño anónimo sí cede).
  - `"background": true` en el cuerpo (lo manda el SDK en la sincronización automática, sin que el usuario haya pedido nada): **nunca** se lleva una compra de un cliente real, sea cual sea la política (`409`). Solo la restauración explícita o una compra hecha por el usuario aplican la política. Evita que una instalación nueva sin sesión le quite el acceso al cliente que sí tiene sesión.
  - Una compra **nueva** que trae el id o el token de otro cliente sigue la misma política (con `keep`, `409` siempre).
  - Las notificaciones, la importación y la reconciliación **nunca** cambian de dueño una compra ya enlazada.
- **Coste:** si la compra ya está asociada a ese cliente y se comprobó hace menos de 10 minutos, no se hace ninguna llamada a la tienda.
- **Respuesta:** `{ result: "linked" | "already_linked", …lo mismo que GET /v1/customers/:id }`.

## `POST /v1/import` (sk_)

Importa suscriptores existentes, por ejemplo al migrar desde RevenueCat. Cada elemento es un identificador de compra; el estado se pide a la propia tienda, así que no se importa nada sin verificar.

```json
{ "items": [
  { "store": "app_store", "id": "2000000123456789", "app_user_id": "user-1" },
  { "store": "google_play", "id": "<purchase token>", "app_user_id": "user-2" }
] }
```

- Entre 1 y 20 elementos por llamada; para más, se repite la llamada. En el plan gratuito de Cloudflare conviene enviar unos 5 por llamada, por el límite de CPU y de peticiones salientes. Cada elemento se guarda por separado, así que reintentar es seguro.
- **Apple:** `id` es cualquier ID de transacción del cliente. Se consulta `Get All Subscription Statuses`, primero en producción y luego en sandbox, y se importan todas sus suscripciones. Si no hay suscripciones (compra vitalicia o sin renovación), se consulta `Get Transaction Info`. Necesita la clave .p8.
- **Google:** `id` es el purchase token. Se consulta `subscriptionsv2`. Necesita la cuenta de servicio.
- `app_user_id` solo se usa si la compra no trae ya uno (`appAccountToken` en Apple, `obfuscatedAccountId` en Google).
- Se puede repetir sin problema: un estado importado más antiguo que el guardado no lo sobrescribe.
- Los webhooks que genera llevan `source: "import"`.

Respuesta, un resultado por elemento: `imported`, `not_found`, `not_tracked` (consumible), `bundle_mismatch`, `invalid` (firma no válida), `invalid_id` (Google: no es un purchase token, por ejemplo un número de pedido), `skipped: …` (falta configuración) o `error: …` (fallo temporal; se puede reintentar ese elemento).

```json
{ "results": [{ "store": "app_store", "id": "2000000123456789", "result": "imported" }] }
```

## Lecturas para el panel (sk_)

Las tres usan la misma lógica de estado que `GET /v1/customers/:id`.

- `GET /v1/subscriptions?app_user_id=&limit=&cursor=`: suscripciones, de la más reciente a la más antigua, con el mismo objeto que `subscriptions` en la API de clientes más `id` y `app_user_id`. `next_cursor` da la página siguiente.
- `GET /v1/events?limit=&cursor=&days=`: avisos de las tiendas, de más reciente a más antiguo, sin el contenido. `days` limita a los últimos N días. `GET /v1/events/:id` lo incluye.
- `GET /v1/metrics/overview`: `total`, `active`, `active_by_store`, `production_by_store` (con acceso, solo producción), `billing_issue`, `by_status`, `trials`, `mrr`, `no_period`, `at_risk` (a punto de perder el acceso), `no_user` (compras sin ID de cliente), `production_total` y `webhooks_failed`. `production_by_store`, `production_total`, `trials`, `at_risk`, `no_user` y `mrr` cuentan solo producción.
  - **`mrr`:** `{ tienda: { moneda: importe } }`, sin sumar nunca entre tiendas ni monedas. Cuenta solo las suscripciones pagadas y al día:
    - activas, renovables y de producción;
    - fuera de prueba gratuita, de cobro fallido y del margen de renovación;
    - con periodo de cobro conocido, pasado a un mes.

    Una suscripción cancelada cuenta hasta que caduca. Las que no tienen periodo conocido se cuentan en `no_period`.
- `GET /v1/metrics/subscriptions`: todas las compras en una lista compacta, para gráficas que se filtran entre sí en el navegador.
  - Cada fila lleva `status`, `active` y `until` calculados en el servidor, y `now` da su hora.
  - Hasta 5000 filas, primero las de acceso más largo: si sobran, caen las caducadas más antiguas y `truncated: true`.
- `GET /v1/metrics/activity?days=90&environment=Production`: pasos del ciclo de vida por día UTC, tipo, tienda y producto.
  - Los tipos son los mismos que los de los webhooks.
  - `since` indica desde cuándo hay historia; no se reconstruye lo anterior.
  - Una compra importada aparece en su fecha real de inicio.
- `GET /v1/metrics/daily?days=90`: una foto por día (la primera revisión de cada día UTC), con los mismos campos que `overview`.
- `GET /v1/customers/:id/history` (sk_): el ciclo de vida de un cliente en todas sus compras, del más antiguo al más reciente.

## Webhooks salientes y métricas de cobros

Ver [Webhooks y recuperación de cobros](webhooks.md).

## `GET /v1/export/:table` (sk_)

Exportación completa de la app, paginada.
- `table` puede ser `products`, `subscriptions`, `events` o `billing_issues`. En `events`, el `payload` va como JSON.
- Parámetros: `?limit=` (de 1 a 1000, 500 por defecto) y `?cursor=`, con el `next_cursor` de la página anterior. Cuando `next_cursor` es `null`, no hay más páginas.
- Las claves de API y las credenciales de las tiendas no se exportan nunca.

```json
{ "table": "products", "rows": [{ "store": "app_store", "product_id": "pro_mensual", "entitlement": "pro" }], "next_cursor": null }
```

El SDK y el panel dependerán de este formato. Cualquier cambio que rompa compatibilidad irá en `v2`.
