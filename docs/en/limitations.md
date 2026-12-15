# Known limitations and technical debt

*[Versión en español](../limitaciones.md)*

Simplifications made on purpose. In the code each one carries a `ponytail:` comment that explains the ceiling and how to improve it. To list them: `grep -rn "ponytail:" src dashboard/src`.

## Functionality

| Area | Limitation | When to improve it |
|---|---|---|
| Apple | A REFUND of an old period revokes the whole purchase and delays expiry. In practice refunds affect the latest transaction. | If it shows up: revoke only if `tx.expiresDate` is equal to or later than the stored one |
| Apple | Consumables are not recorded. | When the SDK needs their history (separate purchases table) |
| Apple | Without `appAccountToken`, the purchase is not linked to any customer (unless the import says so). | The SDK sends it at purchase time |
| Google | Only the first line item of each purchase is read: subscriptions with add-ons are not handled well. | One row per line item |
| Google | One-time payments: consumption is not detected; quantity is ignored; a partial refund revokes the whole purchase; no price. | If someone sells consumables with access |
| Google | One-time payments only arrive if Play Console has their notifications enabled; there is no other way to discover them. `/v1/import` does not accept them. | Import by product id |
| Google | If every notification of an old purchase was lost before a plan change, querying it later would insert it without the "replaced" mark. | If it happens |
| Google | Importing from RevenueCat needs the purchase token, which RevenueCat does not show (only the order number). | Import by order number |
| Webhooks | On Workers, retries only run with the hourly cron: short ones are rounded up to the next hour. | With queues (paid plan) |
| Renewal margin | `transitions()` does not take it into account; the final expiry is announced by the sweep. | — |
| Dashboard | No user accounts: one `sk_` key per app, kept per tab. | Managed cloud (phase 3) |
| Dashboard | The compact purchase list is capped at 5000 rows (those with access first). | Pagination or server-side aggregates |

## Performance and scale

| Area | Limitation | Improvement |
|---|---|---|
| Cron | All apps share one invocation (CPU, D1 queries and outgoing requests). | Split each app into its own Cloudflare Queues message |
| Apple reconciliation | A pending history larger than fits in one invocation never finishes. | Store the pagination token and a fixed end date |
| Google reconciliation | Each lookup is an outgoing request; on the free plan the budget has to be small. | Paid plan |
| Sweep | Walks `subscriptions` with no index on the deadline. | Add an index when the table grows |
| Metrics | `overview` reads every purchase of the app on each call. | Counters or more frequent snapshots |
| ETag | Saves bandwidth, not the D1 read. | Per-customer cache |

## Security

| Area | Limitation | Improvement |
|---|---|---|
| Pub/Sub | Token in the URL, which does not rotate. | Verify Google's OIDC JWT; option to rotate it |
| Vault | A single operator key. | Per-customer keys and KMS (phase 2.5) |
| Webhooks | DNS rebinding: a public name that resolves to a private IP gets through. | Resolve and pin the IP |
| Apple | No OCSP; OIDs are searched in the DER without full ASN.1 parsing. | If Apple revokes an intermediate |

## Data not fully verified

- **Apple retries:** that they last several days comes from memory; that is why the overlap window is 7 days.
- **Apple's web URL for managing subscriptions:** not verified; inside the app, the documented way is `showManageSubscriptions`.
- **Real Google responses** (`purchases.products`, one-time-payment RTDN): built from the official documentation, but not yet tested with a real purchase.

## Apple reconciliation

- A single cursor for production and sandbox: if one of the two always fails (a never-published test app gets 401 in production), the cursor does not advance and every run re-reads the other one's whole window. What was already processed costs one query per page. Improvement: one cursor per environment.
- For the same reason, the `reconcile` check stays at `recommended` on those apps.

## SDK: `POST /v1/purchases`

- No rate limit per key: with the public key, random (well-formed) Google tokens cost one Google lookup each. A limit will be added when needed.
- A purchase is linked to the first customer who presents it. If a user switches app accounts, the purchase does not transfer by itself; a transfer rule has to be decided (RevenueCat allows it on restore).
- A wrong link is fixed with `PUT /v1/subscriptions/:store/:id/owner` (`sk_`); there is no dashboard button yet.
- Without Apple credentials in the app, the server trusts the signed transaction the device sends, which may be old (for example from before a refund of a one-time payment). With credentials it asks Apple, and if Apple does not answer it replies 503 instead of trusting it.
- With the public key anyone can create token and attribute rows for made-up IDs, with no per-key rate limit.
