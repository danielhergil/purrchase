# App Store (Apple)

*[English version](../en/apple.md)*

Archivos: `src/apple.ts` (verificación y conversión), `src/apple-api.ts` (cliente de la App Store Server API) y `src/app.ts` (`ingestApple`, `appleStatusSteps`, `reconcileApple`, `/v1/import`).

Hay tres formas de enterarse de lo que pasa en Apple:

1. **Avisos (push):** App Store Server Notifications V2, que Apple envía a nuestra URL.
2. **Revisión periódica:** el historial de avisos de Apple y la consulta del estado de cada suscripción.
3. **Importación:** `POST /v1/import` con un número de transacción.

## Configuración que necesita cada app

| Dato | Dónde se pone | Para qué |
|---|---|---|
| `apple_bundle_id` | Ajustes → App, o `PATCH /v1/app` | Rechazar avisos de otras apps |
| URL de avisos `/v1/apple/<app_id>/notifications` | App Store Connect → la app → Información de la app → Notificaciones del servidor (V2) | Recibir avisos |
| Clave de compras dentro de la app (.p8, Key ID, Issuer ID) | Ajustes → Credenciales, o `PUT /v1/credentials/app_store` | Revisión periódica e importación |

La clave se crea en App Store Connect → Usuarios y acceso → Integraciones → Compra dentro de la app. Es mejor crear una propia y no reutilizar la de RevenueCat, para poder revocarla por separado. El archivo .p8 solo se puede descargar una vez.

## Verificación de la firma (`verifyAppleJws`)

Todo lo que viene de Apple es un JWS (JSON firmado). Se verifica con `node:crypto`, que funciona igual en Node y en Workers:

1. El algoritmo tiene que ser `ES256` y la cabecera tiene que traer una cadena `x5c` de al menos dos certificados.
2. Comprueba la cadena hoja → intermedio → **raíz fijada** (`certs/AppleRootCA-G3.cer`). La raíz que venga dentro de `x5c` se ignora siempre.
3. La huella SHA-256 de la raíz fijada tiene que ser la de Apple Root CA G3.
4. OID de Apple: `1.2.840.113635.100.6.11.1` en la hoja y `1.2.840.113635.100.6.2.1` en el intermedio. Se buscan en el DER, sin un análisis ASN.1 completo.
5. Firma con la clave de la hoja, en formato `ieee-p1363`.
6. Los certificados tienen que ser válidos en la fecha `signedDate`.
7. No se consulta la revocación en línea (OCSP).

`verifyNotification` verifica el aviso exterior y los JWS anidados (`signedTransactionInfo`, `signedRenewalInfo`). En la fase 0 se midió que cuesta unos 1,1 ms de CPU por aviso en Workers ([fase 0](../fase-0-spikes.md)).

## Flujo de un aviso (`POST /v1/apple/:appId/notifications`)

```
1. Busca la app; si no existe, 404.
2. ingestApple:
   a. Verifica el JWS; si falla → 400 (Apple no reintenta un 400).
   b. bundleId distinto del de la app → 400.
   c. INSERT del evento con ON CONFLICT DO NOTHING (clave: app_id + notificationUUID).
   d. Si ya estaba procesado → 200 {duplicate: true}.
   e. appleToSubscription → applySub → batch: upsert + eventos + processed = 1.
3. 200. Un error de base de datos → 500, y Apple reintenta.
```

Si el batch del paso e falla, el evento queda con `processed = 0` y el reintento de Apple lo vuelve a aplicar.

## Conversión (`appleToSubscription`)

| Campo | Origen |
|---|---|
| `original_tx_id` | `transactionInfo.originalTransactionId` |
| `app_user_id` | `transactionInfo.appAccountToken` (la app tiene que pasarlo al comprar con StoreKit 2) |
| `product_id` | `transactionInfo.productId` |
| `status` | `revoked` si hay `revocationDate` o el aviso es `REVOKE`; si no, `data.status` (1 active, 2 expired, 3 billing_retry, 4 grace, 5 revoked); si no viene (pagos que no son suscripción), `expired` si ya pasó la fecha y `active` si no |
| `expires_at` | `expiresDate`; nulo en compras vitalicias |
| `grace_expires_at` | `renewalInfo.gracePeriodExpiresDate` |
| `auto_renew` | `renewalInfo.autoRenewStatus` |
| `environment` | `data.environment` |
| `signed_date` | `signedDate` del aviso |
| `started_at` | `originalPurchaseDate` |
| `offer` | `offerDiscountType = FREE_TRIAL` → `free_trial`; otra oferta → `discount`; si no, `base` |
| `period` | Ver [estado y acceso](estado-y-acceso.md#periodo-de-cobro-y-fase) |
| precio | `renewalInfo.renewalPrice`/`currency` (lo próximo que se cobrará); si no viene, `transactionInfo.price` |

**Avisos que se guardan pero no cambian nada:** `TEST`, los resúmenes (`summary`), los consumibles, `CONSUMPTION_REQUEST` y `REFUND_DECLINED`. Los dos últimos pueden traer una transacción de un periodo antiguo y harían retroceder la fecha de caducidad.

## Cliente de la App Store Server API (`appleApiClient`)

- **Autenticación:** JWT ES256 firmado con el .p8 (`kid` = Key ID, `iss` = Issuer ID, `aud = appstoreconnect-v1`, `bid` = bundle ID, 5 minutos). Se reutiliza durante 4 minutos.
- **Hosts:** `api.storekit.apple.com` (producción) y `api.storekit-sandbox.apple.com` (sandbox).
- **Llamadas:**
  - `statuses(env, txId)`: Get All Subscription Statuses (`/inApps/v1/subscriptions/{id}`). Devuelve la última transacción y la renovación de cada suscripción del cliente; `null` si es 404.
  - `transaction(env, txId)`: Get Transaction Info, para compras vitalicias o sin renovación.
  - `history(env, {startDate, endDate, onlyFailures}, token)`: Get Notification History, paginado.
- Cualquier respuesta que no sea 2xx (salvo el 404 de las dos primeras) lanza un error.

## Importación (`POST /v1/import`, elementos `app_store`)

Para traer clientes que ya existían (por ejemplo, desde RevenueCat). Hasta 20 elementos por llamada: `{store: "app_store", id: <cualquier transactionId del cliente>, app_user_id?}`.

1. `statuses` en producción y, si da 404, en sandbox.
2. Si el bundle de la respuesta no es el de la app → `bundle_mismatch`.
3. Si no hay suscripciones (compra vitalicia o sin renovación): `transaction` → `appleToSubscription`. Un consumible → `not_tracked`.
4. Si las hay: `appleStatusSteps` convierte cada `lastTransactions` igual que un aviso (`notificationType: "IMPORT"`, con el `signedDate` de la transacción) y aplica.
5. `app_user_id`, si se pasa, solo se usa cuando Apple no trae `appAccountToken`.

Resultados posibles: `imported`, `not_found`, `not_tracked`, `bundle_mismatch`, `invalid` (firma) o `error: …` (fallo pasajero, se puede reintentar ese elemento).

**Comprobado con datos reales (11/12/2026):** una suscripción mensual real de una app del autor, importada desde su número de transacción coincide con RevenueCat en producto, caducidad (al segundo), precio (6,99 EUR) y entorno.

## Revisión periódica (`reconcileApple`)

Se ejecuta cada hora (cron en Workers, temporizador en Node) o a mano con `POST /v1/reconcile`. Necesita bundle ID, clave .p8 y `CREDENTIALS_KEY`; si falta algo, responde `skipped`.

### Paso 1: historial de avisos

1. Ventana: desde el cursor menos 7 días de solape hasta el inicio de la ejecución. La primera vez mira 30 días atrás; nunca más de 179 días (Apple guarda 180).
2. Primera ejecución: historial completo, útil al migrar. Las siguientes: solo entregas fallidas (`onlyFailures: true`).
3. Recorre todas las páginas, en producción y en sandbox. Cada entorno va aparte: un error en uno (por ejemplo, el 401 que da producción para una app de pruebas que nunca se ha publicado) no impide leer el otro, pero el cursor no avanza y el error queda en `last_error`.
4. Por página, una sola consulta a la base de datos (en bloques de 90) para saber qué `notificationUUID` ya están procesados. Esos se saltan sin verificar la firma, que es lo caro.
5. Lo nuevo pasa por `ingestApple` con `source = 'reconcile'`.
6. El cursor solo avanza si se leyó todo sin errores y sin agotar el presupuesto.

> **Ojo:** el historial solo contiene avisos V2 que Apple intentó entregar. Si la app no tiene URL de avisos configurada (caso de la app real probada el 11/12/2026), el historial sale vacío y solo funciona el paso 2.

### Paso 2: estado de cada suscripción

Con el presupuesto que sobra del paso 1:

1. Elige las suscripciones de Apple no revocadas cuya caducidad cae entre hace 30 días y mañana, empezando por las que lleven más tiempo sin consultar (`ORDER BY COALESCE(checked_at, 0)`). Las vitalicias no entran.
2. Para cada una, `statuses` en su entorno. Si responde y el bundle coincide, se aplica con `appleStatusSteps` (misma conversión que la importación).
3. Siempre, salga como salga (aplicado, 404, firma no válida u otra app), marca `checked_at = ahora`. Nunca toca `signed_date`.
4. Cuenta en `recovered` cada suscripción cuyo acceso cambió (lo tenía y ya no, o al revés) o que quedó revocada.

Así recupera renovaciones, caducidades, reintentos de cobro, reembolsos y nuevas suscripciones con el mismo `originalTransactionId` cuyo aviso nunca llegó, aunque no figuren como fallidos en el historial.

El paso 2 tiene su propio `try`: un error de Apple para la rotación y guarda el error, pero **no** impide que avance el cursor del paso 1.

### Respuesta

```json
{ "recovered": 1, "already_had": 3, "invalid": 0, "refreshed": 4, "complete": true, "error": null }
```

### Presupuesto

`reconcileBudget` (variable `RECONCILE_BUDGET`, 50 por defecto) es el máximo de avisos verificados más suscripciones consultadas en cada ejecución y app. Cada aviso cuesta unos 1,1 ms de CPU; cada consulta de estado, al menos dos verificaciones por suscripción de la respuesta. En el plan gratuito de Workers (10 ms de CPU por invocación) hay que bajarlo a unos 5 entre todas las apps.
