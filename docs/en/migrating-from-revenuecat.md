# Migrating from RevenueCat

*[Versión en español](../migrar-desde-revenuecat.md)*

This guide reflects what the server allows today. What is missing is at the end, so we do not promise more than exists.

## Equivalents

| RevenueCat | Here |
|---|---|
| Project / App | App (`POST /v1/admin/apps`), with its `apple_bundle_id` and `google_package_name` |
| Public / Secret API key | `pk_…` (in the app) and `sk_…` (on your server) |
| Entitlement | Entitlement: any name you choose (`pro`), assigned to products with `PUT /v1/products/...` |
| Product | Store product, by its ID as is (`pro_monthly`) |
| App User ID | `app_user_id`: the `appAccountToken` on Apple and the `obfuscatedAccountId` on Google, which your app passes when buying |
| `GET /subscribers/{id}` | `GET /v1/customers/:id` (format in the [API](api.md)) |
| RevenueCat webhooks | Signed webhooks with the same event names where they mean the same ([webhooks](webhooks.md)); the body format and the signature change |
| Offerings / Paywalls / Experiments | No equivalent, and none planned for phase 1 |

## Steps

1. **Create the app and save its keys.** See [Development](../desarrollo.md) (in Spanish) or the [getting started guide](getting-started.md).
2. **Map products to entitlements:** copy RevenueCat's product table, one `PUT /v1/products/:store/:productId` call per product.
3. **Upload the credentials:**
   - On Apple, the .p8 key of the App Store Server API (`PUT /v1/credentials/app_store`). It is the same one RevenueCat uses; you can reuse it.
   - On Google, the service account JSON (`PUT /v1/credentials/google_play`).
4. **Notifications in parallel:**
   - **Apple:** App Store Connect has one production URL and one sandbox URL, but V2 notifications only go to one URL per environment. If RevenueCat occupies the production one, the usual approach is to test in sandbox first and switch the production one on cut-over day.
   - **Google:** Pub/Sub allows several subscriptions on the same topic. Add a push subscription with our `google_push_path` and RevenueCat keeps receiving its own.
5. **Change the app** so it identifies the user when buying, with the same ID you already used in RevenueCat:
   - in StoreKit 2, `appAccountToken` (a UUID);
   - in Google Billing, `setObfuscatedAccountId`.

   If your RevenueCat App User IDs are not UUIDs, you will need a mapping table on your server for Apple.
6. **Read entitlements** with `GET /v1/customers/:id` using the `pk_`. The response carries an ETag, so you can poll it often without downloading anything if nothing changed.
7. **Cut-over:** point Apple's production URL at ours and upload the .p8.
   - The first reconciliation with Apple asks for the full history of the last 30 days, not only failed deliveries. That loads subscribers who had activity in that period, even if RevenueCat received those notifications.
   - If the queue is large, it completes over several hourly runs.
   - Later runs only ask for the notifications Apple failed to deliver.

8. **Import existing subscribers** with `POST /v1/import` ([API](api.md)). Otherwise an annual subscriber with no recent activity would not appear until their next renewal.
   - **Apple:** RevenueCat's transaction export ("Scheduled Data Exports", *Transactions* feed) has what is needed:
     - `store` = `app_store`;
     - `original_store_transaction_id`: the ID to import;
     - `rc_original_app_user_id`: the user.

     Subscriptions and lifetime purchases are imported. Consumables answer `not_tracked`.
   - **Google:** that export only carries the order number (`orderId`), not the *purchase token*, and Google's API needs the token. An order number answers `invalid_id`. Options:
     - take the tokens from your own backend, if you stored them;
     - wait for each subscription's next notification (renewal, cancellation…);
     - have the app send your server the token of its active purchases (Billing Library, `queryPurchasesAsync`) and your server imports it.
   - **Anonymous users:** if in RevenueCat they had an anonymous ID (`$RCAnonymousID:…`), your app will have to query with that same ID or its equivalent in your system.

   ```js
   // node import.mjs transactions.csv   (environment variables: server URL and SK)
   import { readFileSync } from "node:fs";
   const [head, ...rows] = readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => l.split(","));
   const col = (r, name) => r[head.indexOf(name)];
   const byId = new Map(); // one row per renewal: one import per subscription
   for (const r of rows) if (col(r, "store") === "app_store")
     byId.set(col(r, "original_store_transaction_id"), { store: "app_store", id: col(r, "original_store_transaction_id"), app_user_id: col(r, "rc_original_app_user_id") });
   const items = [...byId.values()];
   for (let i = 0; i < items.length; i += 5) {
     const res = await fetch(`${process.env.URL}/v1/import`, { method: "POST",
       headers: { authorization: `Bearer ${process.env.SK}`, "content-type": "application/json" },
       body: JSON.stringify({ items: items.slice(i, i + 5) }) });
     for (const r of (await res.json()).results) if (r.result !== "imported") console.log(r);
   }
   ```
   - The CSV is read naively, without quotes; for a real one use a CSV library.
   - The column names come from RevenueCat's documentation; it has not been tested with a real file.

## What is still missing for a complete migration

- **Google purchases from RevenueCat's export:** see step 8.
- **Google one-time products** (purchases that are not subscriptions): new purchases grant lifetime access if one-time-product notifications are enabled in Play Console. Those from before the cut-over cannot be imported yet (`/v1/import` does not accept them). Only map non-consumable products to an entitlement.

## Leaving

- **Full export:** `GET /v1/export/:table` (`products`, `subscriptions`, `events`), paginated. See the [API](api.md).
- **Self-hosted:** the database is a single SQLite file. Copying it is already a full export.
- **What is never exported:** API keys and store credentials.
