# Data model

*[Versión en español](../servidor/modelo-de-datos.md)*

The schema is in `migrations/`. The same SQL files serve D1 (Cloudflare) and SQLite (`node:sqlite` when self-hosted). They are applied in name order, each one only once:

- **Node:** `migrate()` in `src/node.ts` applies them at startup. Each migration runs in its own transaction and is recorded in the `schema_migrations` table.
- **Workers:** `wrangler d1 migrations apply DB` (locally `npm run dev` does it).

Conventions:
- **Dates:** milliseconds since 1970 (UTC), in `INTEGER` columns. The API returns them as ISO 8601.
- **Amounts:** in thousandths of the currency (`price_milli`, `amount_milli`), with the ISO 4217 currency in another column. Different currencies are never added.
- **Multi-tenant:** almost every table carries `app_id`. Every query filters by the `app_id` of the key making the request, never by one coming in the URL or the body.

## Migrations

| File | What it adds |
|---|---|
| `0001_init.sql` | `apps`, `api_keys`, `products`, `events`, `subscriptions` |
| `0002_google.sql` | `apps.google_package_name`, `apps.google_push_token`, `store_credentials` table |
| `0003_reconcile.sql` | `events.source`, `reconcile_state` table |
| `0004_replaced.sql` | `subscriptions.replaced_at` (plan changes on Google) |
| `0005_webhooks.sql` | `apps.webhook_url`, `webhook_events` and `billing_issues` tables |
| `0006_prices.sql` | price in `subscriptions` and amount in `billing_issues` |
| `0007_renewal_margin.sql` | `apps.renewal_margin_hours` |
| `0008_lifecycle.sql` | `subscriptions.started_at`, `period`, `offer`; `subscription_events` and `daily_metrics` tables |
| `0009_checked_at.sql` | `subscriptions.checked_at` (rotation of Apple queries) |
| `0010_identity.sql` | `apps.transfer_policy` (`transfer` by default, or `keep`); `account_tokens` table (`app_id`, `token`, `app_user_id`, `created_at`: the UUID the SDK sets as `appAccountToken`) |
| `0011_attributes.sql` | `subscriber_attributes` table (`app_id`, `app_user_id`, `key`, `value`, `updated_at`) |
| `0012_sdk_purchase.sql` | `apps.sdk_purchase_at` |

## Tables

### `apps`
A customer's app. Equivalent to a RevenueCat **project**: it carries the iOS and the Android app at once.

| Column | Meaning |
|---|---|
| `id` | `app_` + 9 random bytes in base64url. |
| `name` | Display name, up to 100 characters. |
| `apple_bundle_id` | iOS bundle ID. Apple notifications from another bundle are rejected. |
| `google_package_name` | Android package name. Pub/Sub messages from another package are ignored. |
| `google_push_token` | Random token of the Pub/Sub push URL. Stored in plain text on purpose: a forged push only triggers a query to Google, which is the authority. |
| `webhook_url` | Destination of outgoing webhooks. The signing secret is encrypted in `store_credentials`. |
| `renewal_margin_hours` | Optional renewal margin, 0 to 72 hours. 0 = off. |
| `sdk_purchase_at` | First time the SDK reported a purchase (`POST /v1/purchases`), even if the store notification arrived first and there was nothing to write. Used by the `sdk.first_purchase` check. |
| `created_at` | Creation. |

### `api_keys`
| Column | Meaning |
|---|---|
| `hash` | Hex SHA-256 of the full key. The key itself is never stored. |
| `app_id` | App it belongs to. |
| `kind` | `pk` (public, goes inside the mobile app and only reads one customer) or `sk` (secret, for servers and the dashboard). |

### `products`
Which entitlement each store product grants. Primary key `(app_id, store, product_id, entitlement)`: one product can grant several entitlements and several products the same entitlement.

### `events`
Every store notification as it arrived, already verified and decoded, stored once.

| Column | Meaning |
|---|---|
| `id` | Apple: `notificationUUID`. Google: Pub/Sub `messageId`. Together with `app_id` it is the key that prevents duplicates. |
| `store`, `type` | Store and type. On Google the type is `SUBSCRIPTION_<n>`, `VOIDED_PURCHASE`, `ONE_TIME_PRODUCT`, `TEST` or `OTHER`. |
| `payload` | Decoded JSON. Nested JWS strings (`signed…`) are removed and their already-verified version remains. |
| `processed` | 1 once the change has been applied. If processing fails it stays 0 and the store's retry applies it again. |
| `source` | `push` (arrived at the store URL) or `reconcile` (recovered from Apple's history). |

### `subscriptions`
The last known state of each purchase, subscription or one-time payment. Key `(app_id, store, original_tx_id)`.

| Column | Meaning |
|---|---|
| `original_tx_id` | Apple: `originalTransactionId`. Google: `purchaseToken`. |
| `app_user_id` | The app's customer. Apple: `appAccountToken`. Google: `obfuscatedExternalAccountId`. An import can set it if the store carries none. Once set, it is not erased. |
| `product_id` | Current product (changes on an Apple plan change). |
| `status` | State per the store: `active`, `grace`, `billing_retry`, `paused`, `expired` or `revoked`. The state the customer sees is computed separately (see [state and access](../servidor/estado-y-acceso.md), in Spanish). |
| `expires_at` | End of the paid period. **NULL = lifetime purchase.** On Google only one-time-payment rows have it null: Google subscriptions never leave it empty. |
| `grace_expires_at` | End of the grace period (Apple). On Google, the grace period already extends `expires_at`. |
| `auto_renew` | 1, 0 or NULL (not applicable). |
| `revoked_at` | Refund or revocation. On Google it persists even if a later query does not mention it; on Apple, `REFUND_REVERSED` removes it. |
| `replaced_at` | Google: the purchase was replaced by a plan change. No later query undoes it. |
| `environment` | `Production` or `Sandbox`. |
| `signed_date` | Date of the newest data applied. It orders: older data never overwrites newer data. |
| `price_milli`, `currency` | Price of the next renewal. Apple: `renewalPrice` (or the transaction's). Google: `recurringPrice`, without taxes. NULL if the store does not say; data without a price does not erase the previous one. |
| `started_at` | First purchase of the series. The oldest one seen always wins. |
| `period` | Billing period (`P1W`, `P1M`, `P2M`, `P3M`, `P6M`, `P1Y`). NULL if not known for sure; then it does not enter MRR. |
| `offer` | Current phase: `base`, `free_trial` or `discount`. |
| `checked_at` | Last time the periodic reconciliation asked Apple about this row. Only used for rotation; it never orders data. |

Index: `subscriptions_by_user (app_id, app_user_id)`, for the customers API.

### `store_credentials`
Encrypted credentials, one per `(app_id, store)`.

| `store` | What it holds | Visible `label` |
|---|---|---|
| `app_store` | JSON `{key_id, issuer_id, private_key}` of the in-app purchase key (.p8) | Key ID |
| `google_play` | Service account JSON | `client_email` |
| `webhook` | Signing secret of outgoing webhooks | Webhook URL |

`iv` and `ciphertext` are in base64url; `key_version` allows rotating the operator key later. Encryption is described in [security](security.md).

### `reconcile_state`
State of the periodic reconciliation per app and store: `cursor` (start of the last complete run), `last_run_at`, `last_error` (shown in the dashboard) and `recovered_total`.

### `webhook_events`
Outbox of webhooks (the *transactional outbox* pattern). The `id` is deterministic (`store:purchase:TYPE:date`), so repeating a computation never duplicates a delivery.

| Column | Meaning |
|---|---|
| `attempts` | Attempts made. |
| `next_attempt_at` | Next attempt. NULL = delivered (`delivered_at` set) or given up (failed). |
| `last_error` | Last error (`HTTP 500`, timeout…). |

Partial index `webhook_events_due` on `next_attempt_at`. Finished rows older than 30 days are deleted in the daily sweep.

### `billing_issues`
One failed-payment episode per row: `started_at`, `resolved_at`, `outcome` (`recovered` or `lost`) and amount (`amount_milli`, `currency`). If recovered, the amount is what was charged; if lost, the price that would have been charged. It is recorded whether or not the app has a webhook.

### `subscription_events`
Life-cycle history for the charts: initial purchase, renewal, failed payment, cancellation, expiration, refund, plan change… Same types and ids as webhooks. `at` is **when it happened**, not when we found out (for example, an imported purchase is dated at its real start). Indexes by date and by purchase.

### `daily_metrics`
One snapshot per app and UTC day (`YYYY-MM-DD`). `data` is the JSON of `computeMetrics`. The first cron run of each day takes it; later ones find the row and do not recompute.

## Invariants the code takes for granted

1. **Order by `signed_date`:** the upsert only writes if `excluded.signed_date >= subscriptions.signed_date`.
2. **Null `expires_at` only on lifetime purchases.** On Google, null ⇔ one-time payment (`googleProductToRow`). Google's reconciliation uses this to avoid sending one-time payments to `subscriptionsv2`.
3. **Access is not stored:** it is computed when read. An expiry without a notification needs to write nothing to remove access.
4. **Google's `revoked_at` and `replaced_at` are sticky:** no later query erases them.
5. **`checked_at` orders nothing.** Touching `signed_date` to rotate would make a real notification arriving late get ignored.
6. **No secret leaves the database:** the export excludes `api_keys` and `store_credentials`, and `GET /v1/app` only returns the `label`s.
