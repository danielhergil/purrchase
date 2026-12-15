# API

*[Versión en español](../api.md)* · The machine-readable reference is [`openapi.yaml`](../openapi.yaml).

Version `v1`. Responses are JSON and dates use ISO 8601 format, in UTC.

## `POST /v1/apple/:appId/notifications`

The URL configured in App Store Connect as the destination of App Store Server Notifications V2, one per app.

**Request body:** `{ "signedPayload": "<JWS>" }`, as Apple sends it.

| Response | When |
|---|---|
| `200 {"ok": true}` | The notification was processed. Also for TEST and for types that do not change state. |
| `200 {"ok": true, "duplicate": true}` | It had already been processed. |
| `400` | The signature is not valid, the body is malformed or the `bundleId` is not the app's. |
| `404` | The app does not exist. |
| `500` | Internal failure. Apple will retry the notification. |

## Authentication

| Credential | What it allows |
|---|---|
| `ADMIN_TOKEN` (operator) | `/v1/admin/*`: create and list apps. If it is not set or has fewer than 32 characters, those routes answer 404. |
| `sk_…` (an app's secret key) | Manage that app: products, keys and data. Also read customers. |
| `pk_…` (public, goes in the app) | Only `GET /v1/customers/:id`. With it, management routes answer 403. |

- Everything goes in `Authorization: Bearer …`.
- The app being acted on always comes from the key, never from the URL or the body.
- If the body's JSON is malformed, the response is 400.

## `POST /v1/admin/apps` (operator)

Body: `{ "name": "My app", "apple_bundle_id": "com.mycompany.app" }`. `apple_bundle_id` is optional.

Response `201`:

```json
{ "app": { "id": "app_…", "name": "My app", "apple_bundle_id": "com.mycompany.app" },
  "keys": { "public": "pk_…", "secret": "sk_…" } }
```

The keys are shown only this once; the server stores only their hash.

`GET /v1/admin/apps` lists the apps.

## `GET /v1/app` and `PATCH /v1/app` (sk_)

- **GET** returns the app and all its products.
- **PATCH** accepts `{ "name"?: …, "apple_bundle_id"?: …, "google_package_name"?: …, "renewal_margin_hours"?: 0-72, "transfer_policy"?: "transfer" | "keep" }`.
- **GET** includes `google_push_path` and the stored credentials, but only their `label`.

## `PUT /v1/credentials/app_store` (sk_)

- **Body:** `{ "key_id": "ABC123DEFG", "issuer_id": "<uuid>", "private_key": "<.p8 PEM>" }`. These are the details of an App Store Server API key created in App Store Connect.
- **Validation:** the key is imported when uploaded, so a key that is not P-256 is rejected with 400.
- **Encryption:** stored encrypted; the `label` is the `key_id`. Without `CREDENTIALS_KEY` on the server, it responds 503.

## `POST /v1/reconcile` (sk_)

Reconciles both of the key's app stores now; it is the dashboard's "Reconcile now" button. Response:

```json
{ "app_store":   { "recovered": 1, "already_had": 3, "invalid": 0, "refreshed": 4, "complete": true, "error": null },
  "google_play": { "recovered": 1, "refreshed": 4, "voids_seen": 2, "complete": true, "error": null } }
```

- If a store lacks configuration (`apple_bundle_id` or `google_package_name`, or its credentials), that store responds `{ "skipped": "…" }`.
- `refreshed` is how many subscriptions near expiry were queried again at the store (on Apple, with `Get All Subscription Statuses`).
- On Apple, `recovered` adds the notifications recovered from the history and the subscriptions whose access changed when their status was queried.
- On Google, `recovered` counts subscriptions whose access changed (from having it to not, or the reverse) or that ended up revoked. Date extensions, such as the grace period's, do not count.
- `GET /v1/app` includes `reconcile`: cursor, last run, last error and total recovered.

## `PUT /v1/credentials/google_play` (sk_)

- **Body:** the Google service account JSON, as downloaded from Google Cloud. Maximum 16 KB.
- **Response:** `{ "store": "google_play", "label": "<client_email>", "google_push_path": "/v1/google/<app>/notifications?token=…" }`.
- **Encryption:** stored encrypted with AES-256-GCM and never returned. `GET /v1/app` only shows the `label`.
- **No key on the server:** if `CREDENTIALS_KEY` is not set, it responds `503`.

## `POST /v1/google/:appId/notifications?token=…`

The URL configured as the push endpoint of the Real-time Developer Notifications Pub/Sub subscription.

**Body:** the Pub/Sub envelope, `{ "message": { "messageId", "data": base64(DeveloperNotification) } }`.

**How each message is processed:**
- **Voiding (`voidedPurchaseNotification`):** queries the purchase again.
  - It marks it as `revoked` only if Google considers it finished (`SUBSCRIPTION_STATE_EXPIRED`).
  - It does not revoke it if Google considers it active: the refund of a single renewal may leave it that way.
  - Nor does it revoke it in account hold or if its expiry just passed, because the user can still recover the payment with the same token.
  - A revocation is not undone by later queries.
- **One-time payment (`oneTimeProductNotification`):**
  - Type 1 (purchased): queries `purchases.products`. If purchased (`purchaseState` 0) it stores it with lifetime access (`expires_at: null`) and acknowledges it if needed. Pending or cancelled: no access.
  - Type 2 (cancelled) and voiding with `productType` 2: revokes the stored purchase without querying it again. If we do not know it, it does nothing.
  - Consumption is not taken into account: Google does not notify when the app consumes a purchase. Only map **non-consumable** products to an entitlement.
  - No price: `purchases.products` does not give one.
  - Google only sends these notifications if one-time product notifications are enabled in Play Console.
- The notification only says that something changed, without the state. That is why every subscription message queries `purchases.subscriptionsv2` at Google again.
- If the purchase is pending acknowledgement (`acknowledgementState` PENDING) and still grants access, it acknowledges it (`:acknowledge`) before storing anything. If it is not acknowledged within 3 days, Google refunds it.

**Responses:**

| Response | When |
|---|---|
| `200` | Processed, duplicate, another app's `packageName`, test notification, or Google responds 404/410 for the token. |
| `401` | The `token` is missing or wrong. Also before credentials are uploaded, because until then the token does not exist. |
| `500` | Transient failure: Google gives 5xx or 429, the network fails, or the credentials cannot be decrypted (for example, if `CREDENTIALS_KEY` changed). Pub/Sub retries it. |

**Google states and how they are stored:**

| Google state | Stored as |
|---|---|
| ACTIVE | `active` |
| CANCELED | `active` with renewal off; the customer sees `cancelled` until the expiry date |
| IN_GRACE_PERIOD | `grace`; Google already extends `expiryTime` to the end of the grace period |
| ON_HOLD | `billing_retry`; the date is already in the past, so no access |
| PAUSED | `paused`; no access while it lasts, and it resumes with the same token |
| EXPIRED | `expired`, final state |
| PENDING | Not stored |

## `PUT /v1/products/:store/:productId` (sk_)

Body: `{ "entitlements": ["pro"] }`.
- Replaces the entitlements that product grants. With `[]` the product is deleted.
- The change applies on the next customer read.
- `store` accepts `app_store` and `google_play`.
- Each entitlement must match `[A-Za-z0-9_.-]{1,64}`; at most 20 per product.

## `POST /v1/keys` and `DELETE /v1/keys` (sk_)

- **POST** with `{ "kind": "pk" | "sk" }` responds `201 { "key": "…" }`.
- **DELETE** with `{ "key": "<key to delete>" }` deletes that key. The key making the request cannot be deleted; that way you never lock yourself out.
- **To rotate a key:** create a new one, deploy it and delete the old one.

## `GET /v1/customers/:id`

Returns a customer's entitlements. `:id` is the customer's identifier in your app, the same value passed as `appAccountToken` when buying with StoreKit (a UUID).

**Authentication:** `pk_…` or `sk_…`. If missing or invalid, it responds `401`.

If the customer has no purchases, it responds `200` with empty objects, not `404`.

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

- `entitlements[x].expires_at` is `null` on lifetime purchases. If there is a grace period, it includes those days.
- `subscriptions` is keyed by `originalTransactionId`.
- `status` can be `active`, `cancelled` (keeps access until it expires), `grace`, `paused`, `expired`, `revoked`, `replaced` (Google: replaced by a plan change; the new purchase grants access) or `pending_renewal` (see renewal margin).
- **Renewal margin** (`renewal_margin_hours` in `PATCH /v1/app`, 0 to 72; 0 by default, off):
  - A subscription with auto-renew and no billing problems keeps access for those hours after its expiry while the renewal notification arrives, for example if the store is down.
  - While it lasts, `status` is `pending_renewal` and `renewal_margin_until` says until when; outside the margin it is `null`.
  - It covers neither cancellations nor failed payments: the store has its own grace period for those.
  - It grants access nobody has paid for yet; that is why it has to be turned on deliberately.
  - The `EXPIRATION` webhook waits for the margin to end.
  - In `entitlements`, `renewal_margin: true` indicates that access is due only to the margin.
  - Turning it on also affects subscriptions that expired in the last few hours: some may show as active again even though their `EXPIRATION` was already sent. The source of truth remains `GET /v1/customers/:id`.
- Test (sandbox) purchases also grant access. They are told apart by the `environment` field.
- `billing_issue`: if the last charge failed, it carries until when access is kept and a link to fix the payment. See [Webhooks and failed-payment recovery](webhooks.md).

**ETag:** the response carries an `ETag`. If the request includes `If-None-Match` with the same value and nothing changed, it responds `304` with no body.

## `PUT /v1/customers/:id/attributes` (pk_ or sk_) and `GET` (sk_)

Customer attributes, with the same rules as RevenueCat: `{ "attributes": { "$email": "a@b.c", "plan": "x", "old_plan": null } }`.

- The app **writes** with the public key and **cannot read** (the key is inside the app); `GET` requires `sk_`.
- Up to 50 custom attributes per customer; key up to 40 characters, starting with a letter and containing only letters, numbers, `-` and `_`; value up to 500. `null` or `""` deletes.
- Keys with `$` are reserved (`$email`, `$displayName`, `$phoneNumber`, `$fcmTokens`, `$apnsTokens`, `$idfa`, `$idfv`, `$gpsAdId`, `$adjustId`, `$appsflyerId`, `$firebaseAppInstanceId`, `$mixpanelDistinctId`, `$campaign`, `$mediaSource`... the same names as RevenueCat). An unknown `$` key gives 400.
- Device identifiers and attribution data keep the **first** value written.
- On login, an anonymous customer's attributes move to the account; if both have the same key, the account's wins.
- Do not store sensitive data or subscription state: anyone with the public key can write.

## `PUT /v1/subscriptions/:store/:id/owner` (sk_)

`{ "app_user_id": "uid" | null }`: moves a purchase to another customer or unlinks it (`null`). It is the way to fix a wrong link. It emits `TRANSFER` with `source: admin`. Responds 404 if the purchase does not exist.

## `GET /v1/check` (sk_)

Is the app well connected? Returns `{ ok, checks: [{ id, status, fix }] }`. `status` is `ok`, `missing` (must be fixed; the global `ok` is false) or `recommended` (works, but with fewer guarantees). `fix` says what to do, with the exact call. The checks are: the server's credentials key, store configured, products, public key, and per store: bundle id or package, credentials, and whether any notification has arrived yet; plus the last reconciliation error and whether the SDK has reported any purchase yet (`sdk.first_purchase`; it counts even if the store notification arrived first and the SDK received `already_linked`, thanks to `apps.sdk_purchase_at`). A test app that is never published leaves `reconcile` at `recommended` forever (Apple answers 401 in production); that is expected. It is the signal a person or an agent uses to know the integration is finished.

## Errors

Every error carries `{ "error": "…", "hint": "…" }`: `error` is stable for code, `hint` says what to do next. Some add `detail`.

## `POST /v1/identify` (pk_ or sk_)

The SDK's `logIn`: `{ "app_user_id": "uid", "anonymous_id": "$anon_<uuid>" }` (the second is optional).

- Returns `account_token`, a stable UUID per customer that the SDK sets as `appAccountToken` (Apple) and `obfuscatedAccountId` (Google) on every purchase. That way, when a store notification arrives with that token, the server knows which customer it belongs to and the link is not overwritten.
- With `anonymous_id`, that anonymous customer's purchases and tokens move to `app_user_id` (here the whole anonymous customer does move). Knowing the random UUID is the proof of ownership. Only anonymous IDs move: `$anon_<uuid>` and `$RCAnonymousID:<32 hex>` (RevenueCat's, for imported customers).
- `created` indicates the customer did not exist.
- Valid IDs: 1 to 100 characters, no `/`, none of the reserved ones (`null`, `guest`, `undefined`, `0`, `-1`, `[]`...). The `$` prefix is only valid for anonymous ones. Imports with `sk_` do not go through this validation.

## `POST /v1/purchases` (pk_ or sk_)

Called by the SDK on purchase or restore: it reports which purchase was made and by whom. It is the **only** route where a public key writes, and what it can write is proven by the store, not by the caller.

```json
{ "store": "app_store", "app_user_id": "firebase-uid", "signed_transaction": "<StoreKit 2 jwsRepresentation>" }
{ "store": "google_play", "app_user_id": "uid", "purchase_token": "…", "kind": "subscription | product", "product_id": "only for product" }
```

- **Apple:** the JWS is verified against Apple's chain like a notification. Id, product and bundle come from the JWS, never from the body. With the app's credentials, Apple is asked (the subscription's state or, for one-time payments, the transaction) and, if Apple does not answer, `503` so it is retried; without credentials, the device's transaction is applied. Xcode purchases (local StoreKit) are not signed by Apple and are rejected: test with sandbox.
- **Google:** the token is asked to Google, which decides. Invalid format: 400 without calling Google.
- **Who keeps the purchase** (the app's `transfer_policy`, in `PATCH /v1/app`):
  - `transfer` (default): the purchase moves to the last customer who presents it with the store's proof, and the previous one loses access. **Only that purchase** moves (having one purchase proves that purchase, not the customer): the other purchases and the owner's token stay where they were, and an anonymous owner always yields it. A `TRANSFER` webhook is emitted.
  - `keep`: a purchase of another real customer responds `409 already_linked` and does not move (an anonymous owner does yield it).
  - `"background": true` in the body (sent by the SDK on automatic sync, without the user having asked for anything): it **never** takes a purchase from a real customer, whatever the policy (`409`). Only an explicit restore or a purchase made by the user applies the policy. This prevents a fresh install without a session from taking access away from the customer who does have a session.
  - A **new** purchase that carries another customer's id or token follows the same policy (with `keep`, always `409`).
  - Notifications, import and reconciliation **never** change the owner of an already linked purchase.
- **Cost:** if the purchase is already associated with that customer and was checked less than 10 minutes ago, no call to the store is made.
- **Response:** `{ result: "linked" | "already_linked", …the same as GET /v1/customers/:id }`.

## `POST /v1/import` (sk_)

Imports existing subscribers, for example when migrating from RevenueCat. Each item is a purchase identifier; the state is asked to the store itself, so nothing is imported without verification.

```json
{ "items": [
  { "store": "app_store", "id": "2000000123456789", "app_user_id": "user-1" },
  { "store": "google_play", "id": "<purchase token>", "app_user_id": "user-2" }
] }
```

- Between 1 and 20 items per call; for more, repeat the call. On Cloudflare's free plan it is best to send about 5 per call, because of the CPU and outgoing-request limits. Each item is stored separately, so retrying is safe.
- **Apple:** `id` is any of the customer's transaction IDs. `Get All Subscription Statuses` is queried, first in production and then in sandbox, and all its subscriptions are imported. If there are no subscriptions (lifetime or non-renewing purchase), `Get Transaction Info` is queried. It needs the .p8 key.
- **Google:** `id` is the purchase token. `subscriptionsv2` is queried. It needs the service account.
- `app_user_id` is only used if the purchase does not already carry one (`appAccountToken` on Apple, `obfuscatedAccountId` on Google).
- It can be repeated safely: an imported state older than the stored one does not overwrite it.
- The webhooks it generates carry `source: "import"`.

Response, one result per item: `imported`, `not_found`, `not_tracked` (consumable), `bundle_mismatch`, `invalid` (invalid signature), `invalid_id` (Google: not a purchase token, for example an order number), `skipped: …` (missing configuration) or `error: …` (temporary failure; that item can be retried).

```json
{ "results": [{ "store": "app_store", "id": "2000000123456789", "result": "imported" }] }
```

## Reads for the dashboard (sk_)

All three use the same state logic as `GET /v1/customers/:id`.

- `GET /v1/subscriptions?app_user_id=&limit=&cursor=`: subscriptions, newest to oldest, with the same object as `subscriptions` in the customers API plus `id` and `app_user_id`. `next_cursor` gives the next page.
- `GET /v1/events?limit=&cursor=&days=`: store notifications, newest to oldest, without the content. `days` limits to the last N days. `GET /v1/events/:id` includes it.
- `GET /v1/metrics/overview`: `total`, `active`, `active_by_store`, `production_by_store` (with access, production only), `billing_issue`, `by_status`, `trials`, `mrr`, `no_period`, `at_risk` (about to lose access), `no_user` (purchases without a customer ID), `production_total` and `webhooks_failed`. `production_by_store`, `production_total`, `trials`, `at_risk`, `no_user` and `mrr` count production only.
  - **`mrr`:** `{ store: { currency: amount } }`, never added across stores or currencies. It counts only paid, up-to-date subscriptions:
    - active, renewable and in production;
    - outside free trial, failed payment and the renewal margin;
    - with a known billing period, converted to a month.

    A cancelled subscription counts until it expires. Those without a known period are counted in `no_period`.
- `GET /v1/metrics/subscriptions`: all purchases in a compact list, for charts that filter each other in the browser.
  - Each row carries `status`, `active` and `until` computed on the server, and `now` gives its time.
  - Up to 5000 rows, those with the longest access first: if there are more, the oldest expired ones are dropped and `truncated: true`.
- `GET /v1/metrics/activity?days=90&environment=Production`: life-cycle steps per UTC day, type, store and product.
  - The types are the same as the webhooks'.
  - `since` indicates since when there is history; earlier history is not reconstructed.
  - An imported purchase appears at its real start date.
- `GET /v1/metrics/daily?days=90`: one snapshot per day (the first reconciliation of each UTC day), with the same fields as `overview`.
- `GET /v1/customers/:id/history` (sk_): a customer's life cycle across all their purchases, oldest to newest.

## Outgoing webhooks and billing metrics

See [Webhooks and failed-payment recovery](webhooks.md).

## `GET /v1/export/:table` (sk_)

Full export of the app, paginated.
- `table` can be `products`, `subscriptions`, `events` or `billing_issues`. In `events`, the `payload` is JSON.
- Parameters: `?limit=` (1 to 1000, 500 by default) and `?cursor=`, with the previous page's `next_cursor`. When `next_cursor` is `null`, there are no more pages.
- API keys and store credentials are never exported.

```json
{ "table": "products", "rows": [{ "store": "app_store", "product_id": "pro_monthly", "entitlement": "pro" }], "next_cursor": null }
```

The SDK and the dashboard will depend on this format. Any breaking change will go in `v2`.
