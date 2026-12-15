# Eventos, historial y métricas

Cada cambio en una compra genera eventos con un nombre de negocio (compra inicial, renovación, baja…). Esos eventos alimentan tres cosas:
- los **webhooks** a tu servidor (contrato en [webhooks](../webhooks.md));
- el **historial** para las gráficas del panel;
- los **episodios de cobro fallido**, de donde salen las métricas de recuperación.

Código: `src/events.ts` (lógica pura) y `src/app.ts` (cron, envío y rutas de métricas).

## Transiciones (`transitions(before, after, now, linked)`)

Compara la fila anterior con la que quedará (`merge`) y devuelve los tipos de evento. Si el dato nuevo es más antiguo que el guardado, no devuelve nada (el upsert tampoco lo aplica).

| Situación | Eventos |
|---|---|
| Fila nueva | `INITIAL_PURCHASE`, o `PRODUCT_CHANGE` si viene de un cambio de plan de Google (`linked`), o `REFUND` si ya llega revocada; más `BILLING_ISSUE` si llega con cobro fallido |
| Se revoca | `REFUND` (y nada más) |
| Se deshace una revocación | `REFUND_REVERSED` |
| Cambia el producto | `PRODUCT_CHANGE` |
| Avanza la caducidad, mismo producto, sin cobro fallido | `RENEWAL` (las ampliaciones por gracia no son renovaciones) |
| Empieza un cobro fallido | `BILLING_ISSUE` |
| Se apaga / enciende la renovación automática | `CANCELLATION` / `UNCANCELLATION` |
| Pasa a pausada | `SUBSCRIPTION_PAUSED` |
| Tenía acceso y deja de tenerlo | `EXPIRATION` |

Los nombres siguen los de RevenueCat cuando el significado coincide. Están probados como tabla en `test/webhooks.test.ts`.

### Ids deterministas

- `eventId = tienda:compra:TIPO:fecha` (fecha = `signed_date` del cambio).
- `EXPIRATION` usa la fecha límite de acceso (`expirationId`), así que el barrido y un aviso de la tienda sobre la misma caducidad producen el **mismo** id y se envía una sola vez.

## Qué escribe cada cambio (`eventSteps`)

Todo va en el mismo batch que el cambio de estado:

1. **`webhook_events`** (`outbox`): solo si la app tiene URL de webhook. Sin URL no se acumula nada, así que al configurarla no llega una avalancha de eventos antiguos.
2. **`subscription_events`** (`lifecycle`): siempre, para las gráficas. `INITIAL_PURCHASE` se fecha en el inicio real (`started_at`); así una importación no amontona a todos los clientes antiguos en el día de hoy.
3. **`billing_issues`:**
   - `BILLING_ISSUE` abre un episodio.
   - Al salir del cobro fallido, `billingOutcome` lo cierra: `recovered` si el periodo avanzó (hubo cobro) y no hay revocación; si no, `lost`. Cancelar durante la gracia cuenta como perdido.
   - Importe: lo cobrado si se recupera; el precio que se habría cobrado si se pierde. Después de una prueba gratuita se usa el precio de renovación, no 0.

## Envío de webhooks (`deliverWebhooks`)

- Se lanza en segundo plano **después** de responder a la tienda (`waitUntil` en Workers) y además en cada cron.
- **Reserva antes de enviar:** `UPDATE … SET next_attempt_at = ahora + 5 min … RETURNING`. Dos ejecuciones simultáneas no mandan el mismo evento, y si el proceso cae a mitad, se reintenta.
- Como mucho 25 por ejecución.
- **Petición:** `POST` JSON con cabeceras `webhook-id` y `webhook-signature: t=<segundos>,v1=<hex HMAC-SHA256(secreto, "<t>.<cuerpo>")>`. Sin seguir redirecciones, 10 s de límite, y el cuerpo de la respuesta no se lee.
- **Reintentos** (`BACKOFF` en `src/webhooks.ts`): 1 min, 5 min, 30 min, 2 h, 6 h, 12 h y 24 h. Después queda como fallido. En Workers los reintentos solo corren con el cron horario, así que los cortos se redondean a la hora siguiente.
- Al quitar el webhook, los pendientes pasan a fallidos con `last_error = 'webhook removed'`.

## Tareas del cron (`reconcileAll`)

Cada hora (cron `17 * * * *` en Workers; temporizador `RECONCILE_INTERVAL_MINUTES` en Node), en este orden:

1. **Revisión de tiendas:** `reconcileApple` / `reconcileGoogle` para cada app con credenciales. Un fallo en una app no detiene las demás.
2. **Barrido de caducidades (`sweepExpirations`):** como el acceso se calcula al leer, una caducidad sin aviso no escribe nada. El barrido busca fechas límite cruzadas en los últimos 2 días (más el margen máximo de renovación de 72 h) que aún no tengan su `EXPIRATION`, y la crea (webhook si hay URL, e historial siempre). Como mucho 500 filas por ejecución. También borra los registros de webhook terminados de más de 30 días.
3. **Foto diaria (`snapshotDaily`):** para cada app sin foto de hoy (UTC), guarda `computeMetrics` en `daily_metrics`.
4. **Webhooks pendientes:** `deliverWebhooks()`.

## Métricas

### `computeMetrics(rows, t)`

Recorre todas las compras de la app (con la misma `subscriptionView` que la API de clientes) y devuelve:

| Campo | Qué cuenta | Entornos |
|---|---|---|
| `total` | Todas las compras | Todos |
| `active`, `active_by_store` | Con acceso | Todos |
| `by_status` | Por estado visible | Todos |
| `billing_issue` | Con cobro fallido abierto | Todos |
| `production_total` | Compras de producción | Producción |
| `no_user` | Compras sin ID de cliente | Producción |
| `production_by_store` | Con acceso, por tienda | Producción |
| `at_risk` | A punto de perder el acceso: gracia, margen de renovación, o cancelada que acaba en menos de 7 días | Producción |
| `trials` | En prueba gratuita | Producción |
| `mrr` | MRR por tienda y moneda (ver [estado y acceso](estado-y-acceso.md#mrr)) | Producción |
| `no_period` | Excluidas del MRR por periodo desconocido | Producción |

### Rutas de métricas (todas con `sk_`)

| Ruta | Qué devuelve |
|---|---|
| `GET /v1/metrics/overview` | `computeMetrics` en vivo + `webhooks_failed` |
| `GET /v1/metrics/daily?days=1-730` | Las fotos diarias, de la más antigua a la más reciente |
| `GET /v1/metrics/subscriptions` | Lista compacta de todas las compras (máx. 5000, primero las que dan acceso más tiempo), con estado y acceso ya calculados y la hora del servidor. El panel filtra y agrupa en el navegador |
| `GET /v1/metrics/activity?days=&environment=` | Conteo diario de `subscription_events` por tipo, tienda y producto, y la fecha de alta de la app |
| `GET /v1/metrics/billing?days=` | Episodios de cobro fallido: iniciados, recuperados, perdidos, abiertos, tasa de recuperación, importes por tienda y moneda, serie diaria (`daily`) y el periodo anterior de la misma longitud (`previous`) |
| `GET /v1/customers/:id/history` | La línea de vida de un cliente (todas sus compras, de la más antigua a la más reciente) |

`/v1/metrics/billing`:
- Totales y `previous` cuentan los episodios que **empezaron** en la ventana.
- `daily` cuenta los mismos episodios: el fallo en el día que empezó y el resultado en el día que se resolvió. Por eso la suma de `daily` coincide siempre con los totales; hay una prueba que lo comprueba.
- La tasa de recuperación es recuperados ÷ (recuperados + perdidos); los abiertos no cuentan.
