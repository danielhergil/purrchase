# Google Play

*[English version](../en/google.md)*

Archivos: `src/google.ts` (cliente OAuth y conversiones) y `src/app.ts` (`refreshGoogle`, `refreshGoogleProduct`, `revokeStoredGoogle`, `reconcileGoogle` y la ruta de avisos).

Google no manda el estado en sus avisos: solo dice que algo ha cambiado. Por eso cada aviso provoca una consulta a la Google Play Developer API, y lo que guardamos es siempre la respuesta de Google.

## Configuración que necesita cada app

| Dato | Dónde | Para qué |
|---|---|---|
| `google_package_name` | Ajustes → App, o `PATCH /v1/app` | Ignorar avisos de otros paquetes |
| Cuenta de servicio (JSON) | Ajustes → Credenciales, o `PUT /v1/credentials/google_play` (máx. 16 KB) | Consultar compras y confirmarlas |
| URL de push `…/v1/google/<app_id>/notifications?token=…` | Google Cloud: suscripción **push** de Pub/Sub sobre el tema de las notificaciones en tiempo real (RTDN) | Recibir avisos |
| Notificaciones de productos de compra única | Play Console → notificaciones en tiempo real | Sin esto, los pagos únicos no llegan nunca |

La cuenta de servicio necesita permiso en Play Console para ver y gestionar pedidos. Al subirla, el servidor genera el token de la URL de push (si no existía) y devuelve la ruta completa. Pub/Sub admite varias suscripciones sobre el mismo tema, así que se puede recibir en paralelo con RevenueCat.

## Cliente (`googleClient`)

- **OAuth:** JWT RS256 firmado con `crypto.subtle` usando la clave de la cuenta de servicio (scope `androidpublisher`), canjeado en `oauth2.googleapis.com/token`. El token se reutiliza hasta un minuto antes de caducar, y hay un cliente en caché por app (se descarta al subir credenciales nuevas).
- **Errores:** 404 o 410 → `PermanentError` (la compra no existe para Google: no tiene sentido reintentar). Cualquier otro no 2xx → error normal, que acaba en un 500 para que Pub/Sub reintente.
- **Llamadas:**
  - `subscription(pkg, token)`: `purchases.subscriptionsv2.get`.
  - `acknowledge(pkg, productId, token)`: confirmar una suscripción.
  - `product(pkg, productId, token)`: `purchases.products.get` (pago único).
  - `acknowledgeProduct(...)`: confirmar un pago único.
  - `voided(pkg, start, end, pageToken)`: lista de compras anuladas (`type=1`: suscripciones y pagos únicos; Google guarda 30 días).

## Flujo de un aviso (`POST /v1/google/:appId/notifications?token=…`)

```
1. Compara el token de la URL (por hash) con el de la app; si no coincide → 401.
2. Decodifica message.data (base64 → JSON). Mal formado → 200 "ignored" (no tiene sentido reintentar).
3. packageName distinto del de la app → 200 "ignored".
4. Guarda el evento sin duplicados (clave: app_id + messageId). Ya procesado → 200 {duplicate}.
5. Según el tipo:
   - subscriptionNotification          → refreshGoogle (tipo 12 = REVOKED → revocar)
   - voidedPurchaseNotification tipo 1 → refreshGoogle en modo "void"
   - voidedPurchaseNotification tipo 2 → revokeStoredGoogle (pago único)
   - oneTimeProductNotification tipo 1 → refreshGoogleProduct
   - oneTimeProductNotification tipo 2 → revokeStoredGoogle
6. Un batch: cambios + processed = 1. Si hubo cambios, envía los webhooks en segundo plano.
```

Si Google falla de forma pasajera (5xx, 429, red, credenciales que no se pueden descifrar), la ruta responde 500, el evento queda sin procesar y Pub/Sub lo reintenta. Un `PermanentError` se trata como procesado sin cambios.

## Suscripciones

### `refreshGoogle(app, pkg, token, mode, source)`

1. Consulta `subscriptionsv2`.
2. `googleToSubscription` convierte la respuesta. Estados `PENDING` (pago no completado) o sin líneas → no se guarda nada.
3. Si la compra está sin confirmar (`ACKNOWLEDGEMENT_STATE_PENDING`), aún da acceso y no está caducada, la confirma **antes** de guardar nada. Si la confirmación falla, el error hace que Pub/Sub reintente. Google reembolsa y revoca las compras sin confirmar a los 3 días.
4. Decide si revoca:
   - `mode = "revoke"` (aviso `SUBSCRIPTION_REVOKED`): siempre.
   - `mode = "void"` (compra anulada): solo si Google la da por terminada (`SUBSCRIPTION_STATE_EXPIRED`). En retención de cuenta o recién caducada todavía puede recuperarse con el mismo token, y revocar dejaría fuera a un usuario que luego paga. El reembolso de una renovación suelta puede dejarla activa.
5. `applySub`.
6. **Cambio de plan:** si la respuesta trae `linkedPurchaseToken` y la compra nueva ya ha empezado (`startTime <= ahora`), marca la compra antigua con `replaced_at`. En el modo DEFERRED, la nueva empieza cuando caduca la antigua, así que la antigua conserva el acceso hasta entonces.

### Conversión (`googleToSubscription`)

| Estado de Google | Se guarda como |
|---|---|
| `ACTIVE` | `active` |
| `CANCELED` | `active` con `auto_renew = 0`: se ve como `cancelled` hasta su fecha |
| `IN_GRACE_PERIOD` | `grace`; Google ya alarga `expiryTime` hasta el final de la gracia |
| `ON_HOLD` | `billing_retry`; `expiryTime` está en el pasado, así que sin acceso |
| `PAUSED` | `paused`; se reanuda con el mismo token |
| `EXPIRED` | `expired` (terminal para ese token) |
| `PENDING` | no se guarda |

Otros campos:
- `app_user_id` ← `externalAccountIdentifiers.obfuscatedExternalAccountId`. La app tiene que pasarlo con `setObfuscatedAccountId` al comprar.
- `product_id`, `expires_at` ← primera línea (`lineItems[0]`). Nunca nulo: si falta, se usa la hora de la consulta, porque nulo significaría vitalicia.
- `environment` ← `Sandbox` si existe `testPurchase`.
- `signed_date` ← **hora de la consulta**, no `eventTimeMillis`: el dato es el estado actual de Google, así que ordena por cuándo lo pedimos.
- `offer` ← `offerPhase` (`freeTrial`, `basePrice` o descuento).
- precio ← `autoRenewingPlan.recurringPrice` (precio de lista sin descuentos ni impuestos).

## Pagos únicos (productos de compra única)

- **`refreshGoogleProduct`:** consulta `purchases.products` con el `sku` del aviso. `googleProductToRow` solo crea fila si `purchaseState = 0` (comprado):
  - `expires_at = null` (acceso vitalicio), `auto_renew = null`, sin precio (la API no lo da);
  - `environment = Sandbox` si `purchaseType = 0` (cuenta de prueba de licencias); promociones (1) y recompensas (2) son reales;
  - `started_at` ← `purchaseTimeMillis`.
- Confirma si `acknowledgementState = 0`, antes de guardar.
- **`revokeStoredGoogle`:** para un reembolso o cancelación de un pago único **no** vuelve a consultar a Google (una compra reembolsada puede dejar de leerse como comprada y la revocación se perdería). Toma la fila guardada y la aplica con `revoked: true`, que genera el evento `REFUND`. Si el token no existe, no hace nada.
- **Solo productos no consumibles:** Google no avisa cuando la app consume una compra, así que un consumible asociado a un acceso contaría como vitalicio.

## Revisión periódica (`reconcileGoogle`)

Google no tiene historial de entregas fallidas, así que en cada ejecución hace dos cosas, con el presupuesto compartido (`reconcileBudget`):

1. **Compras anuladas:** `voided` desde el cursor menos 1 día (máximo 30 días atrás), recorriendo todas las páginas.
   - Solo mira tokens que tenemos, no revocados y no sustituidos (una consulta por bloque de 90).
   - Pagos únicos (`expires_at` nulo) → `revokeStoredGoogle`, sin llamada a Google.
   - Suscripciones → `refreshGoogle` en modo `void`.
2. **Suscripciones cerca de su caducidad:** las no revocadas, no sustituidas y no terminadas (`status != 'expired'`) que caducan entre hace 30 días y mañana, empezando por la de `signed_date` más antiguo. Cada consulta actualiza `signed_date` (en Google es la hora de la consulta), así que van rotando. Un 404/410 solo la manda al final de la cola.

`recovered` cuenta las compras cuyo acceso cambió o que quedaron revocadas; las ampliaciones de fecha (como la gracia) no cuentan. El cursor solo avanza si la lista de anulaciones se leyó entera sin errores y sin agotar el presupuesto.

## Importación (`POST /v1/import`, elementos `google_play`)

`id` tiene que ser el **purchase token** (no el número de pedido `GPA.…`, que devuelve `invalid_id`). Se consulta `subscriptionsv2` y se aplica como un aviso; `app_user_id` solo se usa si Google no trae uno. Los pagos únicos no se pueden importar todavía (haría falta el id de producto).

> RevenueCat muestra el número de pedido de Google, pero no el purchase token. Importar clientes de Google desde RevenueCat necesitará otra vía (está en la hoja de ruta).
