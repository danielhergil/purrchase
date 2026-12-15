# Architecture

*[Versión en español](../arquitectura.md)*

Overview. The detail of each part is in the `servidor/` and `panel/` documents linked below (some still in Spanish).

## What the system does

```
          ┌──────────── App Store ────────────┐      ┌──────────── Google Play ───────────┐
          │ V2 notifications (JWS)  App Store │      │ RTDN via Pub/Sub   Play Developer  │
          │                   Server API (.p8)│      │ (push)             API (service acct)│
          └──────┬───────────────▲────────────┘      └──────┬───────────────▲─────────────┘
                 │ push          │ reconcile / import        │ push          │ lookup on every notification,
                 ▼               │                           ▼               │ reconcile, import
        ┌───────────────────────────────────────────────────────────────────────────────┐
        │                         createApp (Hono, src/app.ts)                          │
        │  verify → store notification once → convert → applySub → atomic batch         │
        │      (purchase state + events + history + failed payments)                    │
        │  cron: store reconciliation · expiry sweep · daily snapshot · webhooks        │
        └───────┬──────────────────────────┬──────────────────────────┬─────────────────┘
                │ D1 / SQLite              │ GET /v1/customers/:id     │ signed POST (HMAC)
                ▼                          ▼  (pk_, from the app)      ▼
            database                  customer's mobile app       customer's server
                ▲
                │ /v1/... with sk_ (same origin)
          dashboard /panel/ (React)
```

## Design principles

1. **One core, two environments.** `createApp` does not know whether it runs on Cloudflare Workers (D1) or Node (SQLite). Same SQL, same migrations, same tests.
2. **The store is the source of truth.** State is never invented: Apple is verified by signature; Google is queried again on every notification.
3. **Each notification once, and in order.** A unique key per notification and `signed_date`, so old data never overwrites newer data.
4. **All or nothing.** The state change, its events, the history and the failed-payment episodes are written in the same batch. If it fails, the store retries and everything is recomputed.
5. **Access is computed when read.** No expiry notification is needed to remove access; a sweep announces silent expirations afterwards.
6. **Its own safety net.** The periodic reconciliation recovers what the stores did not deliver, without depending on notifications working.
7. **Minimal dependencies.** The server depends only on `hono`; cryptography, SQLite and HTTP come from the platform.
8. **Multi-tenant by key.** Every request is limited to the app of its key.

## Components

| File | Responsibility | Document |
|---|---|---|
| `src/app.ts` | Routes, applying changes, periodic reconciliation, cron, metrics | [API](api.md), [state and access](../servidor/estado-y-acceso.md) |
| `src/apple.ts` | JWS verification and conversion of Apple notifications | [Apple](apple.md) |
| `src/apple-api.ts` | App Store Server API client | [Apple](apple.md) |
| `src/google.ts` | Google Play OAuth client and conversions | [Google Play](google.md) |
| `src/events.ts` | Transitions, events, history, failed payments | [events and metrics](../servidor/eventos-y-metricas.md) |
| `src/webhooks.ts` | URL validation, HMAC signature, retry schedule | [webhooks](webhooks.md), [security](security.md) |
| `src/vault.ts` | AES-256-GCM encryption of credentials | [security](security.md) |
| `src/db.ts` | `Db` interface (a subset of D1) and SQLite adapter | [running it](../servidor/ejecucion.md) |
| `src/node.ts` | Node server, migrations, static dashboard | [running it](../servidor/ejecucion.md) |
| `src/worker.ts` | Cloudflare Workers entry point and cron | [running it](../servidor/ejecucion.md) |
| `migrations/*.sql` | Schema | [data model](data-model.md) |
| `dashboard/` | Web dashboard | [dashboard](../panel/arquitectura.md), [screens](../panel/pantallas.md) |
| `scripts/demo.ts` | Demo database with 10 invented months | [development](../desarrollo.md) |

## Life cycle of a change

1. **Input:** push notification, periodic reconciliation or import.
2. **Verification:** signature (Apple) or token and package (Google).
3. **Notification record:** `events`, without duplicates.
4. **Conversion** to a `SubscriptionRow` (`appleToSubscription`, `googleToSubscription`, `googleProductToRow`).
5. **`applySub`:** reads the previous row, computes the new one (`merge`) and the events (`transitions`).
6. **Atomic batch:**
   - upsert of `subscriptions`;
   - `webhook_events`, if there is a webhook;
   - `subscription_events`;
   - `billing_issues`;
   - `events.processed = 1`.
7. **Response to the store.** Webhooks are then sent in the background.
8. **Read:** `GET /v1/customers/:id` computes access at that moment (`subscriptionView`).

## Project status

- **Phase 1 (server):** Apple and Google Play (subscriptions and one-time payments), periodic reconciliation of both stores (Apple also per-subscription status), import, encrypted credentials, Node and Docker.
- **Phase 2:** signed webhooks, failed-payment recovery with amounts, renewal margin.
- **Dashboard:** screens with interactive charts, several apps and an "All apps" view, in English and Spanish.
- **Not done:** Stripe and user accounts. See the [roadmap](../hoja-de-ruta.md) and [limitations](limitations.md).
