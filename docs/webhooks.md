# Webhooks salientes y recuperación de cobros

*[English version](en/webhooks.md)*

## Webhooks: avisos a tu servidor

Cuando cambia una suscripción, el servidor envía un `POST` a la URL que configures.

### Configuración (sk_)

- `PUT /v1/webhook` con `{ "url": "https://…" }`. Responde `{ url, secret }`.
  - El `secret` solo se muestra una vez y cada `PUT` genera uno nuevo.
  - La URL tiene que ser `https` y apuntar a un servidor público: se rechazan `localhost`, las IP privadas y las URL con usuario y contraseña.
  - En autoalojado, `WEBHOOK_ALLOW_INSECURE=1` permite `http` y servidores locales, solo para desarrollo.
  - Necesita `CREDENTIALS_KEY`; sin ella responde `503`.
- `DELETE /v1/webhook`: quita la URL. Los envíos pendientes pasan a fallidos.
- `POST /v1/webhook/test`: envía un evento `TEST` al momento.
- `GET /v1/webhook/events?status=pending|delivered|failed`: los últimos 100 envíos, con intentos y último error.
- `POST /v1/webhook/events/:id/redeliver`: vuelve a enviar uno.

Los eventos solo se guardan mientras hay una URL configurada. Si la añades más tarde, no recibirás de golpe todo lo anterior.

### Contrato

- **Al menos una vez y sin orden garantizado.** Usa `id` para no procesar dos veces el mismo evento.
- **La verdad está en `GET /v1/customers/:id`.** El evento lleva el estado de la suscripción en ese momento; si dudas, consulta al cliente.
- **Responde 2xx rápido.** El cuerpo de tu respuesta no se lee. Las redirecciones no se siguen. Hay 10 segundos de límite.
- **Reintentos:** el plan es a 1 min, 5 min, 30 min, 2 h, 6 h, 12 h y 24 h (unos 2 días en total). Después el evento queda como `failed` y se puede reenviar a mano.
  - Los reintentos solo se ejecutan cuando llega un evento nuevo de la misma app o cuando pasa la revisión periódica: cada hora, tanto en Cloudflare como en autoalojado. En la práctica, los primeros reintentos tardan hasta una hora.
  - Con `RECONCILE_INTERVAL_MINUTES=0` no hay revisión periódica y nada se reintenta solo.
- Los registros de envío se borran a los 30 días.

```json
{
  "id": "app_store:1000:RENEWAL:1797000000000",
  "type": "RENEWAL",
  "created_at": "2026-12-11T10:00:00.000Z",
  "app_id": "app_…",
  "source": "push",
  "store": "app_store",
  "app_user_id": "user-1",
  "subscription": {
    "id": "1000", "product_id": "pro_monthly", "status": "active",
    "expires_at": "2027-01-11T10:00:00.000Z", "grace_expires_at": null,
    "auto_renew": true, "revoked_at": null, "environment": "Production"
  }
}
```

`source` dice de dónde viene el cambio:
- `push`: aviso de la tienda;
- `reconcile`: recuperado por la revisión horaria. La primera revisión con Apple carga hasta 30 días de historial, así que puede traer compras antiguas;
- `sweep`: caducidad detectada sin aviso de la tienda.

| `type` | Cuándo |
|---|---|
| `INITIAL_PURCHASE` | Primera vez que vemos la compra |
| `RENEWAL` | La fecha de expiración avanza (también al recuperar un cobro fallido) |
| `PRODUCT_CHANGE` | Cambio de plan |
| `CANCELLATION` / `UNCANCELLATION` | Se desactiva o reactiva la renovación automática (sigue teniendo acceso hasta la fecha) |
| `BILLING_ISSUE` | Falla el cobro: periodo de gracia o reintentos |
| `SUBSCRIPTION_PAUSED` | Pausa en Google |
| `EXPIRATION` | Se pierde el acceso |
| `REFUND` / `REFUND_REVERSED` | Reembolso, o su anulación en Apple |
| `TRANSFER` | Una compra cambia de cliente (`transferred_from`, `transferred_to`, `subscription_id`, `source`: `sdk` o `admin`) |
| `TEST` | `POST /v1/webhook/test` |

Los nombres coinciden con los de RevenueCat donde significan lo mismo.

### Verificar la firma

Cabecera `webhook-signature: t=<segundos>,v1=<hex>`, donde `v1 = HMAC-SHA256(secret, "<t>.<cuerpo>")`. Comprueba también que `t` es reciente, para que no te reenvíen un evento antiguo.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody, toleranceSec = 300) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSec) return false;
  const want = createHmac("sha256", secret).update(`${m[1]}.${rawBody}`).digest();
  return timingSafeEqual(Buffer.from(m[2], "hex"), want);
}
```

Usa el cuerpo tal cual llega, antes de convertirlo a JSON.

## Recuperación de cobros fallidos

Una parte grande de las bajas no son voluntarias: la tarjeta falla. La tienda reintenta el cobro, pero el usuario no suele enterarse. Esto ayuda a avisarle a tiempo.

- **En la API de clientes**, cada suscripción con un cobro fallido lleva:
  ```json
  "billing_issue": { "access_until": "2026-12-17T10:00:00.000Z", "manage_url": "https://play.google.com/store/account/subscriptions?sku=pro&package=com.ejemplo" }
  ```
  Si no hay problema, vale `null`. Con esto la app puede mostrar "actualiza tu forma de pago" con un enlace directo.
  - **Google:** enlace a la gestión de esa suscripción en Play, tal como lo documenta Google.
  - **Apple:** dentro de la app, la ruta documentada es `showManageSubscriptions` de StoreKit. La URL web que devolvemos no está verificada en la documentación de Apple.
- **Webhook `BILLING_ISSUE`**, para avisar al usuario por correo o notificación.
- **Métricas:** `GET /v1/metrics/billing?days=30` (sk_). Trae los totales del periodo, `amounts` por tienda y moneda, `daily` (fallos por día de inicio y resultados por día de cierre, en UTC) y `previous` (los mismos totales en el periodo anterior de igual duración).
  ```json
  { "days": 30, "started": 12, "recovered": 7, "lost": 3, "open": 2, "recovery_rate": 0.7,
    "amounts": { "app_store": { "EUR": { "recovered": 69.93, "lost": 29.97 } }, "google_play": { "EUR": { "recovered": 9.99, "lost": 0 } } } }
  ```
  - Un episodio termina como `recovered` solo si se vuelve a cobrar (el periodo avanza). Cancelar durante la gracia cuenta como `lost`.
  - Se registra aunque no haya webhook configurado.
  - `amounts`: dinero por tienda y moneda, sin convertir ni sumar entre tiendas, porque tratan los impuestos distinto. En `recovered`, el precio de renovación al recuperarse; en `lost`, el último precio de renovación conocido.
  - Los episodios sin precio conocido (por ejemplo, anteriores a la migración `0006`) cuentan en `started`, `recovered` y `lost`, pero no en `amounts`, así que las cifras pueden no cuadrar.

### De dónde salen los precios

| Tienda | Campo | Qué es |
|---|---|---|
| Apple | `renewalPrice` y `currency` de la información de renovación; si no hay, `price` y `currency` de la transacción | Precio de la próxima renovación, en milésimas. Apple no dice si incluye impuestos. |
| Google | `lineItems[].autoRenewingPlan.recurringPrice` | Precio de la próxima renovación (tarifa actual). Según Google, sin descuentos ni impuestos. |

En ambas tiendas es el precio de la próxima renovación, no el de lo último cobrado: tras una prueba gratuita, lo que está en juego es el precio completo.

- Son importes brutos, antes de la comisión de la tienda.
- Si una notificación no trae precio, se conserva el último conocido.
- También aparecen en la API de clientes y en los webhooks como `price: { amount, currency }`, o `null` si no se conoce.
