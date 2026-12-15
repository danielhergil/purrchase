# Outgoing webhooks and failed-payment recovery

*[Versión en español](../webhooks.md)*

## Webhooks: notifications to your server

When a subscription changes, the server sends a `POST` to the URL you configure.

### Configuration (sk_)

- `PUT /v1/webhook` with `{ "url": "https://…" }`. Responds `{ url, secret }`.
  - The `secret` is shown only once and every `PUT` generates a new one.
  - The URL must be `https` and point to a public server: `localhost`, private IPs and URLs with user and password are rejected.
  - Self-hosted, `WEBHOOK_ALLOW_INSECURE=1` allows `http` and local servers, for development only.
  - It needs `CREDENTIALS_KEY`; without it, it responds `503`.
- `DELETE /v1/webhook`: removes the URL. Pending deliveries become failed.
- `POST /v1/webhook/test`: sends a `TEST` event immediately.
- `GET /v1/webhook/events?status=pending|delivered|failed`: the last 100 deliveries, with attempts and last error.
- `POST /v1/webhook/events/:id/redeliver`: sends one again.

Events are only stored while a URL is configured. If you add it later, you will not receive everything that came before in one go.

### Contract

- **At least once, with no guaranteed order.** Use `id` so you do not process the same event twice.
- **The truth is in `GET /v1/customers/:id`.** The event carries the subscription's state at that moment; if in doubt, query the customer.
- **Respond 2xx quickly.** The body of your response is not read. Redirects are not followed. There is a 10-second limit.
- **Retries:** the schedule is 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h (about 2 days in total). After that the event stays `failed` and can be resent by hand.
  - Retries only run when a new event of the same app arrives or when the periodic reconciliation passes: every hour, on Cloudflare and self-hosted alike. In practice, the first retries take up to an hour.
  - With `RECONCILE_INTERVAL_MINUTES=0` there is no periodic reconciliation and nothing is retried on its own.
- Delivery records are deleted after 30 days.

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

`source` says where the change comes from:
- `push`: store notification;
- `reconcile`: recovered by the hourly reconciliation. The first reconciliation with Apple loads up to 30 days of history, so it can bring old purchases;
- `sweep`: expiry detected without a store notification.

| `type` | When |
|---|---|
| `INITIAL_PURCHASE` | First time we see the purchase |
| `RENEWAL` | The expiry date moves forward (also when a failed payment is recovered) |
| `PRODUCT_CHANGE` | Plan change |
| `CANCELLATION` / `UNCANCELLATION` | Auto-renew is turned off or on again (access continues until the date) |
| `BILLING_ISSUE` | The charge fails: grace period or retries |
| `SUBSCRIPTION_PAUSED` | Pause on Google |
| `EXPIRATION` | Access is lost |
| `REFUND` / `REFUND_REVERSED` | Refund, or its reversal on Apple |
| `TRANSFER` | A purchase changes customer (`transferred_from`, `transferred_to`, `subscription_id`, `source`: `sdk` or `admin`) |
| `TEST` | `POST /v1/webhook/test` |

Names match RevenueCat's where they mean the same.

### Verifying the signature

Header `webhook-signature: t=<seconds>,v1=<hex>`, where `v1 = HMAC-SHA256(secret, "<t>.<body>")`. Also check that `t` is recent, so an old event cannot be replayed to you.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody, toleranceSec = 300) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSec) return false;
  const want = createHmac("sha256", secret).update(`${m[1]}.${rawBody}`).digest();
  return timingSafeEqual(Buffer.from(m[2], "hex"), want);
}
```

Use the body exactly as it arrives, before parsing it as JSON.

## Failed-payment recovery

A large share of cancellations are not voluntary: the card fails. The store retries the charge, but the user usually does not find out. This helps you warn them in time.

- **In the customers API**, every subscription with a failed payment carries:
  ```json
  "billing_issue": { "access_until": "2026-12-17T10:00:00.000Z", "manage_url": "https://play.google.com/store/account/subscriptions?sku=pro&package=com.example" }
  ```
  If there is no problem, it is `null`. With this the app can show "update your payment method" with a direct link.
  - **Google:** a link to managing that subscription in Play, as Google documents it.
  - **Apple:** inside the app, the documented way is StoreKit's `showManageSubscriptions`. The web URL we return is not verified in Apple's documentation.
- **`BILLING_ISSUE` webhook**, to warn the user by email or notification.
- **Metrics:** `GET /v1/metrics/billing?days=30` (sk_). It returns the period totals, `amounts` per store and currency, `daily` (failures by start day and outcomes by closing day, in UTC) and `previous` (the same totals for the previous period of equal length).
  ```json
  { "days": 30, "started": 12, "recovered": 7, "lost": 3, "open": 2, "recovery_rate": 0.7,
    "amounts": { "app_store": { "EUR": { "recovered": 69.93, "lost": 29.97 } }, "google_play": { "EUR": { "recovered": 9.99, "lost": 0 } } } }
  ```
  - An episode ends as `recovered` only if it is charged again (the period moves forward). Cancelling during the grace period counts as `lost`.
  - It is recorded even if no webhook is configured.
  - `amounts`: money per store and currency, not converted or added across stores, because they treat taxes differently. In `recovered`, the renewal price when recovered; in `lost`, the last known renewal price.
  - Episodes with no known price (for example, from before migration `0006`) count in `started`, `recovered` and `lost`, but not in `amounts`, so figures may not add up.

### Where prices come from

| Store | Field | What it is |
|---|---|---|
| Apple | `renewalPrice` and `currency` from the renewal info; if missing, `price` and `currency` of the transaction | Price of the next renewal, in thousandths. Apple does not say whether it includes taxes. |
| Google | `lineItems[].autoRenewingPlan.recurringPrice` | Price of the next renewal (current rate). According to Google, without discounts or taxes. |

On both stores it is the price of the next renewal, not of the last charge: after a free trial, what is at stake is the full price.

- They are gross amounts, before the store's commission.
- If a notification carries no price, the last known one is kept.
- They also appear in the customers API and in webhooks as `price: { amount, currency }`, or `null` if unknown.
