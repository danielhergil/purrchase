# Modelo de datos

*[English version](../en/data-model.md)*

El esquema está en `migrations/`. Los mismos archivos SQL sirven para D1 (Cloudflare) y para SQLite (`node:sqlite` en el autoalojado). Se aplican en orden de nombre y cada uno una sola vez:

- **Node:** `migrate()` en `src/node.ts` las aplica al arrancar. Cada migración va en su propia transacción y queda anotada en la tabla `schema_migrations`.
- **Workers:** `wrangler d1 migrations apply DB` (en local lo hace `npm run dev`).

Convenciones:
- **Fechas:** milisegundos desde 1970 (UTC), en columnas `INTEGER`. La API las devuelve en ISO 8601.
- **Importes:** en milésimas de la moneda (`price_milli`, `amount_milli`), con la moneda ISO 4217 en otra columna. Nunca se suman monedas distintas.
- **Multiinquilino:** casi todas las tablas llevan `app_id`. Toda consulta filtra por el `app_id` de la clave que hace la petición, nunca por uno que venga en la URL o en el cuerpo.

## Migraciones

| Archivo | Qué añade |
|---|---|
| `0001_init.sql` | `apps`, `api_keys`, `products`, `events`, `subscriptions` |
| `0002_google.sql` | `apps.google_package_name`, `apps.google_push_token`, tabla `store_credentials` |
| `0003_reconcile.sql` | `events.source`, tabla `reconcile_state` |
| `0004_replaced.sql` | `subscriptions.replaced_at` (cambios de plan en Google) |
| `0005_webhooks.sql` | `apps.webhook_url`, tablas `webhook_events` y `billing_issues` |
| `0006_prices.sql` | precio en `subscriptions` e importe en `billing_issues` |
| `0007_renewal_margin.sql` | `apps.renewal_margin_hours` |
| `0010_identity.sql` | `apps.transfer_policy` (`transfer` por defecto, o `keep`); tabla `account_tokens` (`app_id`, `token`, `app_user_id`, `created_at`: el UUID que el SDK pone como `appAccountToken`) |
| `0011_attributes.sql` | tabla `subscriber_attributes` (`app_id`, `app_user_id`, `key`, `value`, `updated_at`) |
| `0012_sdk_purchase.sql` | `apps.sdk_purchase_at` |
| `0008_lifecycle.sql` | `subscriptions.started_at`, `period`, `offer`; tablas `subscription_events` y `daily_metrics` |
| `0009_checked_at.sql` | `subscriptions.checked_at` (rotación de consultas a Apple) |

## Tablas

### `apps`
Una app de un cliente. Equivale a un **proyecto** de RevenueCat: lleva a la vez la app de iOS y la de Android.

| Columna | Significado |
|---|---|
| `id` | `app_` + 9 bytes aleatorios en base64url. |
| `name` | Nombre visible, hasta 100 caracteres. |
| `apple_bundle_id` | Bundle ID de iOS. Las notificaciones de Apple de otro bundle se rechazan. |
| `google_package_name` | Package name de Android. Los mensajes de Pub/Sub de otro paquete se ignoran. |
| `google_push_token` | Token aleatorio de la URL de push de Pub/Sub. Se guarda en claro a propósito: un push falsificado solo provoca una consulta a Google, que es quien manda. |
| `webhook_url` | Destino de los webhooks salientes. El secreto de firma va cifrado en `store_credentials`. |
| `renewal_margin_hours` | Margen de renovación opcional, de 0 a 72 horas. 0 = desactivado. |
| `sdk_purchase_at` | Primera vez que el SDK informó de una compra (`POST /v1/purchases`), aunque el aviso de la tienda llegara antes y no hubiera nada que escribir. Lo usa el check `sdk.first_purchase`. |
| `created_at` | Alta. |

### `api_keys`
| Columna | Significado |
|---|---|
| `hash` | SHA-256 en hex de la clave completa. La clave nunca se guarda. |
| `app_id` | App a la que pertenece. |
| `kind` | `pk` (pública, va dentro de la app móvil y solo lee un cliente) o `sk` (secreta, para servidores y el panel). |

### `products`
Qué acceso (entitlement) da cada producto de cada tienda. Clave primaria `(app_id, store, product_id, entitlement)`: un producto puede dar varios accesos y varios productos el mismo acceso.

### `events`
Cada notificación de una tienda tal como llegó, ya verificada y decodificada, guardada una sola vez.

| Columna | Significado |
|---|---|
| `id` | Apple: `notificationUUID`. Google: `messageId` de Pub/Sub. Junto con `app_id` es la clave que evita duplicados. |
| `store`, `type` | Tienda y tipo. En Google el tipo es `SUBSCRIPTION_<n>`, `VOIDED_PURCHASE`, `ONE_TIME_PRODUCT`, `TEST` u `OTHER`. |
| `payload` | JSON decodificado. Las cadenas JWS anidadas (`signed…`) se quitan y queda su versión ya verificada. |
| `processed` | 1 cuando el cambio ya se aplicó. Si el procesamiento falla queda a 0 y el reintento de la tienda lo vuelve a aplicar. |
| `source` | `push` (llegó por la URL de la tienda) o `reconcile` (recuperado del historial de Apple). |

### `subscriptions`
El último estado conocido de cada compra, sea suscripción o pago único. Clave `(app_id, store, original_tx_id)`.

| Columna | Significado |
|---|---|
| `original_tx_id` | Apple: `originalTransactionId`. Google: `purchaseToken`. |
| `app_user_id` | Cliente de la app. Apple: `appAccountToken`. Google: `obfuscatedExternalAccountId`. Una importación puede ponerlo si la tienda no lo trae. Una vez puesto, no se borra. |
| `product_id` | Producto actual (cambia con un cambio de plan en Apple). |
| `status` | Estado según la tienda: `active`, `grace`, `billing_retry`, `paused`, `expired` o `revoked`. El estado que ve el cliente se calcula aparte (ver [estado y acceso](estado-y-acceso.md)). |
| `expires_at` | Fin del periodo pagado. **NULL = compra vitalicia.** En Google solo las filas de pago único lo tienen nulo: las suscripciones de Google nunca lo dejan vacío. |
| `grace_expires_at` | Fin del periodo de gracia (Apple). En Google, la gracia ya alarga `expires_at`. |
| `auto_renew` | 1, 0 o NULL (no aplica). |
| `revoked_at` | Reembolso o revocación. En Google se mantiene aunque una consulta posterior no lo mencione; en Apple, `REFUND_REVERSED` lo quita. |
| `replaced_at` | Google: la compra fue sustituida por un cambio de plan. Ninguna consulta posterior lo deshace. |
| `environment` | `Production` o `Sandbox`. |
| `signed_date` | Fecha del dato más nuevo aplicado. Ordena: un dato más antiguo nunca sobrescribe uno más nuevo. |
| `price_milli`, `currency` | Precio de la próxima renovación. Apple: `renewalPrice` (o el de la transacción). Google: `recurringPrice`, sin impuestos. NULL si la tienda no lo dice; un dato sin precio no borra el anterior. |
| `started_at` | Primera compra de la serie. Siempre gana la más antigua vista. |
| `period` | Periodo de cobro (`P1W`, `P1M`, `P2M`, `P3M`, `P6M`, `P1Y`). NULL si no se sabe con seguridad; entonces no entra en el MRR. |
| `offer` | Fase actual: `base`, `free_trial` o `discount`. |
| `checked_at` | Última vez que la revisión periódica preguntó a Apple por esta fila. Solo sirve para rotar; nunca ordena datos. |

Índice: `subscriptions_by_user (app_id, app_user_id)`, para la API de clientes.

### `store_credentials`
Credenciales cifradas, una por `(app_id, store)`.

| `store` | Qué guarda | `label` visible |
|---|---|---|
| `app_store` | JSON `{key_id, issuer_id, private_key}` de la clave de compras dentro de la app (.p8) | Key ID |
| `google_play` | JSON de la cuenta de servicio | `client_email` |
| `webhook` | Secreto de firma de los webhooks salientes | URL del webhook |

`iv` y `ciphertext` van en base64url; `key_version` permite rotar la clave del operador más adelante. El cifrado se describe en [seguridad](seguridad.md).

### `reconcile_state`
Estado de la revisión periódica por app y tienda: `cursor` (inicio de la última ejecución completa), `last_run_at`, `last_error` (se muestra en el panel) y `recovered_total`.

### `webhook_events`
Bandeja de salida de los webhooks (patrón *transactional outbox*). El `id` es determinista (`tienda:compra:TIPO:fecha`), así que repetir un cálculo nunca duplica un envío.

| Columna | Significado |
|---|---|
| `attempts` | Intentos hechos. |
| `next_attempt_at` | Próximo intento. NULL = entregado (`delivered_at` puesto) o abandonado (fallido). |
| `last_error` | Último error (`HTTP 500`, tiempo agotado…). |

Índice parcial `webhook_events_due` sobre `next_attempt_at`. Las filas terminadas de más de 30 días se borran en el barrido diario.

### `billing_issues`
Un episodio de cobro fallido por fila: `started_at`, `resolved_at`, `outcome` (`recovered` o `lost`) e importe (`amount_milli`, `currency`). Si se recupera, el importe es lo cobrado; si se pierde, el precio que se habría cobrado. Se registra tenga o no webhook la app.

### `subscription_events`
Historia del ciclo de vida para las gráficas: compra inicial, renovación, cobro fallido, baja, caducidad, reembolso, cambio de plan… Mismos tipos e ids que los webhooks. `at` es **cuándo ocurrió**, no cuándo nos enteramos (por ejemplo, una compra importada se fecha en su inicio real). Índices por fecha y por compra.

### `daily_metrics`
Una foto por app y día UTC (`YYYY-MM-DD`). `data` es el JSON de `computeMetrics`. La toma la primera ejecución del cron de cada día; las siguientes encuentran la fila y no recalculan.

## Invariantes que el código da por ciertos

1. **Orden por `signed_date`:** el upsert solo escribe si `excluded.signed_date >= subscriptions.signed_date`.
2. **`expires_at` nulo solo en compras vitalicias.** En Google, nulo ⇔ pago único (`googleProductToRow`). La revisión de Google usa esto para no mandar pagos únicos a `subscriptionsv2`.
3. **El acceso no se guarda:** se calcula al leer. Una caducidad sin aviso no necesita escribir nada para quitar el acceso.
4. **`revoked_at` y `replaced_at` de Google son pegajosos:** ninguna consulta posterior los borra.
5. **`checked_at` no ordena nada.** Tocar `signed_date` para rotar haría que un aviso real que llegue tarde se ignorase.
6. **Ningún secreto sale de la base de datos:** la exportación excluye `api_keys` y `store_credentials`, y `GET /v1/app` solo devuelve los `label`.
