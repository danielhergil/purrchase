# Estado de una compra y cálculo del acceso

Esta es la lógica central: cómo se guarda cada dato que llega de una tienda y cómo se decide si un cliente tiene acceso. Vive en `src/app.ts` (`applySub`, `upsertSubscription`, `subscriptionView`) y `src/events.ts` (`merge`, `transitions`).

## De la tienda a una fila

Todas las vías (aviso de Apple, aviso de Google, revisión periódica, importación) acaban igual:

1. **Conversión a `SubscriptionRow`:**
   - Apple: `appleToSubscription` (`src/apple.ts`). Ver [Apple](apple.md).
   - Google, suscripciones: `googleToSubscription` (`src/google.ts`). Ver [Google Play](google.md).
   - Google, pagos únicos: `googleProductToRow`.
2. **`applySub(appId, store, sub, source, { revoked, linked })`:**
   1. Lee la fila guardada (`before`).
   2. `withPeriod`: si es Google y el periodo es desconocido, intenta deducirlo del salto de `expires_at` en una renovación a precio normal.
   3. `merge(before, sub)`: calcula cómo quedará la fila, con las mismas reglas que el upsert.
   4. Prepara, sin ejecutarlos: el upsert, la revocación de Google si toca, y los pasos de eventos (`eventSteps`).
3. El llamador ejecuta todo en **un único batch**, junto con `events.processed = 1`. O se aplica todo o nada; si falla, la tienda reintenta y se vuelve a calcular.

## Reglas del upsert (`upsertSubscription`)

- **Orden:** solo escribe si el dato nuevo es igual o más reciente (`signed_date`). Un aviso antiguo que llega tarde no deshace un estado nuevo.
- `app_user_id`: el primer enlace gana frente a notificaciones, importación y reconciliación: ninguna lo cambia una vez puesto. Solo lo mueven `POST /v1/identify` (un cliente anónimo que inicia sesión), `POST /v1/purchases` (según `transfer_policy`) y `PUT /v1/subscriptions/:store/:id/owner`. Un token de cuenta emitido por el servidor (`account_tokens`) se resuelve a su cliente al aplicar cualquier compra.
- `revoked_at`: en Google se conserva (`COALESCE`); en Apple manda el dato nuevo, porque Apple puede anular un reembolso.
- `price_milli`/`currency`: un dato sin precio no borra el precio guardado.
- `started_at`: el más antiguo.
- `period`: se conserva si el producto es el mismo; un cambio de plan lo reinicia.
- `offer`: se conserva si el dato nuevo no lo trae.

`merge()` reproduce exactamente estas reglas en memoria. Hay una prueba (`merge() predicts the stored row`) que compara las dos.

## Cálculo del acceso (`subscriptionView`)

Se ejecuta en cada lectura, con la hora del servidor `t`:

```
paidUntil = expires_at == null ? ∞ : max(expires_at, grace_expires_at ?? 0)
margin    = (auto_renew = 1 y status = active y renewal_margin_hours > 0) ? expires_at + margen : null
inMargin  = paidUntil <= t y margin > t y no revocada y no sustituida
until     = inMargin ? margin : paidUntil
active    = no revocada y no sustituida y until > t
```

### Estado que ve el cliente

Se elige el primero que se cumpla:

| Estado | Condición |
|---|---|
| `revoked` | `revoked_at` puesto (reembolso o revocación). |
| `replaced` | `replaced_at` puesto (Google: el acceso lo da la compra nueva del cambio de plan). |
| `pending_renewal` | Dentro del margen de renovación: aún sin pagar, pero con acceso. |
| `paused` | Sin acceso y la tienda la dio por pausada. |
| `expired` | Sin acceso. Cubre también una caducidad cuyo aviso nunca llegó. |
| `grace` | Con acceso y en periodo de gracia por un cobro fallido. |
| `cancelled` | Con acceso, pero la renovación automática está apagada: caducará en su fecha. |
| `active` | Con acceso y renovándose. |

### Aviso de cobro fallido (`billing_issue`)

Si el estado guardado es `grace` o `billing_retry`, la respuesta incluye `billing_issue` con `access_until` y `manage_url`, el enlace para que el usuario actualice su forma de pago:
- Google: `https://play.google.com/store/account/subscriptions?sku=…&package=…`.
- Apple: `https://apps.apple.com/account/subscriptions`. En la app, lo documentado es `showManageSubscriptions` de StoreKit.

### Margen de renovación

Opcional y desactivado por defecto (`renewal_margin_hours`, de 0 a 72). Si una suscripción que se renueva sola llega a su fecha sin aviso de renovación (caída de la tienda o aviso perdido), mantiene el acceso unas horas más. Es acceso que nadie ha pagado todavía, por eso lo elige cada cliente:
- No cubre cancelaciones (`auto_renew = 0`) ni cobros fallidos.
- La API lo indica con `status = pending_renewal`, `renewal_margin_until` y, en el acceso, `renewal_margin: true`.
- `transitions()` no lo tiene en cuenta: la caducidad final la anuncia el barrido del cron.

## Accesos de un cliente (`GET /v1/customers/:id`)

1. Lee todas las compras del cliente con su producto en `products`.
2. Para cada compra calcula la vista.
3. Para cada acceso se queda con la compra que lo da **más tiempo**: primero las activas, y entre iguales la de fecha límite más lejana. Así una compra caducada no tapa otra activa tras un cambio de plan.
4. Devuelve `entitlements` (por nombre de acceso) y `subscriptions` (por `original_tx_id`).

Las compras sin producto asociado aparecen en `subscriptions` pero no dan ningún acceso. Asociar un producto (`PUT /v1/products/...`) tiene efecto en la siguiente lectura, sin reprocesar nada.

La ruta lleva ETag: si nada ha cambiado, responde `304` sin cuerpo. Ahorra ancho de banda, no la lectura de la base de datos.

## Periodo de cobro y fase

- **`snapPeriod(ms)`** redondea a periodos estándar con un margen del ±8,5 % (los meses tienen 28-31 días). Fuera de eso, desconocido: nunca se adivina.
- **Apple:** el periodo sale de `expiresDate - purchaseDate`, solo en transacciones a precio normal: una prueba de 7 días en un plan mensual no es semanal.
- **Google:** no lo da. Se deduce:
  - de una compra a precio normal consultada en los 2 días siguientes a su inicio (fin − inicio);
  - o del salto de `expires_at` en una renovación a precio normal, del mismo producto y sin cobro fallido antes ni después.
- **Fase (`offer`):** Apple: `FREE_TRIAL` → `free_trial`, otra oferta → `discount`, si no `base`. Google: `offerPhase.freeTrial`, `basePrice` o descuento.

## MRR

`computeMetrics` (`src/app.ts`) suma el MRR por tienda y moneda con estas condiciones:
- con acceso, de producción, que se renueve (`auto_renew` no nulo), con precio y moneda;
- fuera de prueba gratuita, de margen y de cobro fallido;
- con periodo conocido; las que no lo tienen se cuentan en `no_period`.

Importe mensual = precio ÷ meses del periodo (`P1W` ≈ 0,23 meses). Nunca se suman tiendas ni monedas.

El panel repite esta regla en el navegador (`mrr()` en `dashboard/src/viz.ts`) para aplicar filtros: si cambia una, hay que cambiar la otra.
