# App Store (Apple)

*[Versión en español](../servidor/apple.md)*

Files: `src/apple.ts` (verification and conversion), `src/apple-api.ts` (App Store Server API client) and `src/app.ts` (`ingestApple`, `appleStatusSteps`, `reconcileApple`, `/v1/import`).

There are three ways to learn what happens on Apple:

1. **Notifications (push):** App Store Server Notifications V2, which Apple sends to our URL.
2. **Periodic reconciliation:** Apple's notification history and a query for each subscription's status.
3. **Import:** `POST /v1/import` with a transaction number.

## What each app needs

| Item | Where it goes | What for |
|---|---|---|
| `apple_bundle_id` | Settings → App, or `PATCH /v1/app` | Reject notifications from other apps |
| Notifications URL `/v1/apple/<app_id>/notifications` | App Store Connect → the app → App Information → Server Notifications (V2) | Receive notifications |
| In-app purchase key (.p8, Key ID, Issuer ID) | Settings → Credentials, or `PUT /v1/credentials/app_store` | Periodic reconciliation and import |

The key is created in App Store Connect → Users and Access → Integrations → In-App Purchase. It is better to create your own and not reuse RevenueCat's, so you can revoke it separately. The .p8 file can only be downloaded once.

## Signature verification (`verifyAppleJws`)

Everything that comes from Apple is a JWS (signed JSON). It is verified with `node:crypto`, which works the same on Node and Workers:

1. The algorithm must be `ES256` and the header must carry an `x5c` chain of at least two certificates.
2. It checks the chain leaf → intermediate → **pinned root** (`certs/AppleRootCA-G3.cer`). The root that comes inside `x5c` is always ignored.
3. The SHA-256 fingerprint of the pinned root must be Apple Root CA G3's.
4. Apple OIDs: `1.2.840.113635.100.6.11.1` on the leaf and `1.2.840.113635.100.6.2.1` on the intermediate. They are searched in the DER, without full ASN.1 parsing.
5. Signature with the leaf's key, in `ieee-p1363` format.
6. The certificates must be valid on the `signedDate`.
7. Revocation is not checked online (OCSP).

`verifyNotification` verifies the outer notification and the nested JWS (`signedTransactionInfo`, `signedRenewalInfo`). In phase 0 it was measured at about 1.1 ms of CPU per notification on Workers ([phase 0](../fase-0-spikes.md), in Spanish).

## Flow of a notification (`POST /v1/apple/:appId/notifications`)

```
1. Look up the app; if it does not exist, 404.
2. ingestApple:
   a. Verify the JWS; if it fails → 400 (Apple does not retry a 400).
   b. bundleId different from the app's → 400.
   c. INSERT the event with ON CONFLICT DO NOTHING (key: app_id + notificationUUID).
   d. If already processed → 200 {duplicate: true}.
   e. appleToSubscription → applySub → batch: upsert + events + processed = 1.
3. 200. A database error → 500, and Apple retries.
```

If the batch in step e fails, the event stays with `processed = 0` and Apple's retry applies it again.

## Conversion (`appleToSubscription`)

| Field | Source |
|---|---|
| `original_tx_id` | `transactionInfo.originalTransactionId` |
| `app_user_id` | `transactionInfo.appAccountToken` (the app must pass it when buying with StoreKit 2) |
| `product_id` | `transactionInfo.productId` |
| `status` | `revoked` if there is a `revocationDate` or the notification is `REVOKE`; otherwise `data.status` (1 active, 2 expired, 3 billing_retry, 4 grace, 5 revoked); if missing (non-subscription payments), `expired` if the date has passed and `active` if not |
| `expires_at` | `expiresDate`; null for lifetime purchases |
| `grace_expires_at` | `renewalInfo.gracePeriodExpiresDate` |
| `auto_renew` | `renewalInfo.autoRenewStatus` |
| `environment` | `data.environment` |
| `signed_date` | the notification's `signedDate` |
| `started_at` | `originalPurchaseDate` |
| `offer` | `offerDiscountType = FREE_TRIAL` → `free_trial`; another offer → `discount`; otherwise `base` |
| `period` | See [state and access](../servidor/estado-y-acceso.md) (Spanish) |
| price | `renewalInfo.renewalPrice`/`currency` (what will be charged next); if missing, `transactionInfo.price` |

**Notifications that are stored but change nothing:** `TEST`, summaries (`summary`), consumables, `CONSUMPTION_REQUEST` and `REFUND_DECLINED`. The last two may carry a transaction from an old period and would move the expiry date backwards.

## App Store Server API client (`appleApiClient`)

- **Authentication:** an ES256 JWT signed with the .p8 (`kid` = Key ID, `iss` = Issuer ID, `aud = appstoreconnect-v1`, `bid` = bundle ID, 5 minutes). It is reused for 4 minutes.
- **Hosts:** `api.storekit.apple.com` (production) and `api.storekit-sandbox.apple.com` (sandbox).
- **Calls:**
  - `statuses(env, txId)`: Get All Subscription Statuses (`/inApps/v1/subscriptions/{id}`). Returns the latest transaction and renewal of each of the customer's subscriptions; `null` on 404.
  - `transaction(env, txId)`: Get Transaction Info, for lifetime or non-renewing purchases.
  - `history(env, {startDate, endDate, onlyFailures}, token)`: Get Notification History, paginated.
- Any non-2xx response (except the 404 of the first two) throws an error.

## Import (`POST /v1/import`, `app_store` items)

To bring in customers that already existed (for example from RevenueCat). Up to 20 items per call: `{store: "app_store", id: <any transactionId of the customer>, app_user_id?}`.

1. `statuses` in production and, on 404, in sandbox.
2. If the response's bundle is not the app's → `bundle_mismatch`.
3. If there are no subscriptions (lifetime or non-renewing purchase): `transaction` → `appleToSubscription`. A consumable → `not_tracked`.
4. If there are: `appleStatusSteps` converts each `lastTransactions` like a notification (`notificationType: "IMPORT"`, with the transaction's `signedDate`) and applies it.
5. `app_user_id`, if passed, is only used when Apple carries no `appAccountToken`.

Possible results: `imported`, `not_found`, `not_tracked`, `bundle_mismatch`, `invalid` (signature) or `error: …` (a transient failure; that item can be retried).

**Checked with real data (2026-12-11):** a real monthly subscription of one of the author's apps, imported from its transaction number, matches RevenueCat in product, expiry (to the second), price (6.99 EUR) and environment.

## Periodic reconciliation (`reconcileApple`)

It runs every hour (cron on Workers, timer on Node) or by hand with `POST /v1/reconcile`. It needs the bundle ID, the .p8 key and `CREDENTIALS_KEY`; if anything is missing, it responds `skipped`.

### Step 1: notification history

1. Window: from the cursor minus 7 days of overlap to the start of the run. The first time it looks 30 days back; never more than 179 days (Apple keeps 180).
2. First run: full history, useful when migrating. Later ones: only failed deliveries (`onlyFailures: true`).
3. It walks every page, in production and in sandbox. Each environment is separate: an error in one (for example the 401 that production gives for a test app that was never published) does not prevent reading the other, but the cursor does not advance and the error stays in `last_error`.
4. Per page, a single database query (in blocks of 90) to know which `notificationUUID`s are already processed. Those are skipped without verifying the signature, which is the expensive part.
5. What is new goes through `ingestApple` with `source = 'reconcile'`.
6. The cursor only advances if everything was read without errors and without exhausting the budget.

> **Note:** the history only contains V2 notifications that Apple tried to deliver. If the app has no notifications URL configured (the case of the real app tested on 2026-12-11), the history is empty and only step 2 works.

### Step 2: each subscription's status

With the budget left over from step 1:

1. It picks the non-revoked Apple subscriptions whose expiry falls between 30 days ago and tomorrow, starting with those that have gone longest without a check (`ORDER BY COALESCE(checked_at, 0)`). Lifetime ones are not included.
2. For each one, `statuses` in its environment. If it responds and the bundle matches, it is applied with `appleStatusSteps` (the same conversion as import).
3. Always, however it turns out (applied, 404, invalid signature or another app), it sets `checked_at = now`. It never touches `signed_date`.
4. It counts in `recovered` every subscription whose access changed (had it and no longer, or the other way round) or that ended up revoked.

That way it recovers renewals, expirations, billing retries, refunds and new subscriptions with the same `originalTransactionId` whose notification never arrived, even if they do not appear as failed in the history.

Step 2 has its own `try`: an Apple error stops the rotation and saves the error, but does **not** prevent step 1's cursor from advancing.

### Response

```json
{ "recovered": 1, "already_had": 3, "invalid": 0, "refreshed": 4, "complete": true, "error": null }
```

### Budget

`reconcileBudget` (variable `RECONCILE_BUDGET`, 50 by default) is the maximum of verified notifications plus queried subscriptions per run and app. Each notification costs about 1.1 ms of CPU; each status query, at least two verifications per subscription in the response. On Workers' free plan (10 ms of CPU per invocation) it has to be lowered to about 5 across all apps.
