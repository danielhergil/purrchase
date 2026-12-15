# Google Play

*[Versión en español](../servidor/google.md)*

Files: `src/google.ts` (OAuth client and conversions) and `src/app.ts` (`refreshGoogle`, `refreshGoogleProduct`, `revokeStoredGoogle`, `reconcileGoogle` and the notifications route).

Google does not send the state in its notifications: it only says that something changed. That is why every notification triggers a query to the Google Play Developer API, and what we store is always Google's response.

## What each app needs

| Item | Where | What for |
|---|---|---|
| `google_package_name` | Settings → App, or `PATCH /v1/app` | Ignore notifications from other packages |
| Service account (JSON) | Settings → Credentials, or `PUT /v1/credentials/google_play` (max. 16 KB) | Query purchases and acknowledge them |
| Push URL `…/v1/google/<app_id>/notifications?token=…` | Google Cloud: a **push** Pub/Sub subscription on the real-time developer notifications (RTDN) topic | Receive notifications |
| One-time product notifications | Play Console → real-time notifications | Without this, one-time payments never arrive |

The service account needs permission in Play Console to view and manage orders. When uploaded, the server generates the push URL's token (if it did not exist) and returns the full path. Pub/Sub allows several subscriptions on the same topic, so you can receive in parallel with RevenueCat.

## Client (`googleClient`)

- **OAuth:** an RS256 JWT signed with `crypto.subtle` using the service account's key (scope `androidpublisher`), exchanged at `oauth2.googleapis.com/token`. The token is reused until one minute before it expires, and there is one cached client per app (dropped when new credentials are uploaded).
- **Errors:** 404 or 410 → `PermanentError` (the purchase does not exist for Google: retrying is pointless). Any other non-2xx → a normal error, which ends in a 500 so Pub/Sub retries.
- **Calls:**
  - `subscription(pkg, token)`: `purchases.subscriptionsv2.get`.
  - `acknowledge(pkg, productId, token)`: acknowledge a subscription.
  - `product(pkg, productId, token)`: `purchases.products.get` (one-time payment).
  - `acknowledgeProduct(...)`: acknowledge a one-time payment.
  - `voided(pkg, start, end, pageToken)`: list of voided purchases (`type=1`: subscriptions and one-time payments; Google keeps 30 days).

## Flow of a notification (`POST /v1/google/:appId/notifications?token=…`)

```
1. Compare the URL's token (by hash) with the app's; if it does not match → 401.
2. Decode message.data (base64 → JSON). Malformed → 200 "ignored" (retrying is pointless).
3. packageName different from the app's → 200 "ignored".
4. Store the event without duplicates (key: app_id + messageId). Already processed → 200 {duplicate}.
5. By type:
   - subscriptionNotification           → refreshGoogle (type 12 = REVOKED → revoke)
   - voidedPurchaseNotification type 1  → refreshGoogle in "void" mode
   - voidedPurchaseNotification type 2  → revokeStoredGoogle (one-time payment)
   - oneTimeProductNotification type 1  → refreshGoogleProduct
   - oneTimeProductNotification type 2  → revokeStoredGoogle
6. One batch: changes + processed = 1. If there were changes, send webhooks in the background.
```

If Google fails transiently (5xx, 429, network, credentials that cannot be decrypted), the route responds 500, the event stays unprocessed and Pub/Sub retries. A `PermanentError` is treated as processed with no changes.

## Subscriptions

### `refreshGoogle(app, pkg, token, mode, source)`

1. Queries `subscriptionsv2`.
2. `googleToSubscription` converts the response. `PENDING` states (payment not completed) or no line items → nothing is stored.
3. If the purchase is unacknowledged (`ACKNOWLEDGEMENT_STATE_PENDING`), still grants access and has not expired, it acknowledges it **before** storing anything. If acknowledging fails, the error makes Pub/Sub retry. Google refunds and revokes unacknowledged purchases after 3 days.
4. Decides whether to revoke:
   - `mode = "revoke"` (`SUBSCRIPTION_REVOKED` notification): always.
   - `mode = "void"` (voided purchase): only if Google considers it finished (`SUBSCRIPTION_STATE_EXPIRED`). In account hold or just expired it may still be recoverable with the same token, and revoking would lock out a user who then pays. The refund of a single renewal may leave it active.
5. `applySub`.
6. **Plan change:** if the response carries `linkedPurchaseToken` and the new purchase has already started (`startTime <= now`), it marks the old purchase with `replaced_at`. In DEFERRED mode, the new one starts when the old one expires, so the old one keeps access until then.

### Conversion (`googleToSubscription`)

| Google state | Stored as |
|---|---|
| `ACTIVE` | `active` |
| `CANCELED` | `active` with `auto_renew = 0`: shown as `cancelled` until its date |
| `IN_GRACE_PERIOD` | `grace`; Google already extends `expiryTime` to the end of the grace period |
| `ON_HOLD` | `billing_retry`; `expiryTime` is in the past, so no access |
| `PAUSED` | `paused`; resumes with the same token |
| `EXPIRED` | `expired` (terminal for that token) |
| `PENDING` | not stored |

Other fields:
- `app_user_id` ← `externalAccountIdentifiers.obfuscatedExternalAccountId`. The app must pass it with `setObfuscatedAccountId` when buying.
- `product_id`, `expires_at` ← first line item (`lineItems[0]`). Never null: if missing, the query time is used, because null would mean lifetime.
- `environment` ← `Sandbox` if `testPurchase` exists.
- `signed_date` ← **the query time**, not `eventTimeMillis`: the data is Google's current state, so it orders by when we asked.
- `offer` ← `offerPhase` (`freeTrial`, `basePrice` or discount).
- price ← `autoRenewingPlan.recurringPrice` (list price without discounts or taxes).

## One-time payments (one-time products)

- **`refreshGoogleProduct`:** queries `purchases.products` with the notification's `sku`. `googleProductToRow` only creates a row if `purchaseState = 0` (purchased):
  - `expires_at = null` (lifetime access), `auto_renew = null`, no price (the API does not give it);
  - `environment = Sandbox` if `purchaseType = 0` (license-testing account); promotions (1) and rewards (2) are real;
  - `started_at` ← `purchaseTimeMillis`.
- It acknowledges if `acknowledgementState = 0`, before storing.
- **`revokeStoredGoogle`:** for a refund or cancellation of a one-time payment it does **not** query Google again (a refunded purchase may stop reading as purchased and the revocation would be lost). It takes the stored row and applies it with `revoked: true`, which generates the `REFUND` event. If the token does not exist, it does nothing.
- **Non-consumable products only:** Google does not notify when the app consumes a purchase, so a consumable mapped to an entitlement would count as lifetime.

## Periodic reconciliation (`reconcileGoogle`)

Google has no history of failed deliveries, so each run does two things, with the shared budget (`reconcileBudget`):

1. **Voided purchases:** `voided` from the cursor minus 1 day (at most 30 days back), walking every page.
   - It only looks at tokens we have, not revoked and not replaced (one query per block of 90).
   - One-time payments (null `expires_at`) → `revokeStoredGoogle`, with no call to Google.
   - Subscriptions → `refreshGoogle` in `void` mode.
2. **Subscriptions near expiry:** those not revoked, not replaced and not finished (`status != 'expired'`) that expire between 30 days ago and tomorrow, starting with the oldest `signed_date`. Each query updates `signed_date` (on Google it is the query time), so they rotate. A 404/410 only sends it to the end of the queue.

`recovered` counts purchases whose access changed or that ended up revoked; date extensions (like the grace period) do not count. The cursor only advances if the voided list was read in full, without errors and without exhausting the budget.

## Import (`POST /v1/import`, `google_play` items)

`id` must be the **purchase token** (not the `GPA.…` order number, which returns `invalid_id`). `subscriptionsv2` is queried and applied like a notification; `app_user_id` is only used if Google carries none. One-time payments cannot be imported yet (the product id would be needed).

> RevenueCat shows Google's order number but not the purchase token. Importing Google customers from RevenueCat will need another route (it is on the roadmap).
