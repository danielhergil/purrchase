# Documentation

*English · [Español](README.es.md)*

Purrchase is an open-source alternative to RevenueCat: a server that receives purchases from the App Store and Google Play, works out which access each customer has and tells your app (and, if you want, your server). You self-host it (Node, Docker or Cloudflare Workers). Name: **Purrchase** (formerly "open-cats", dropped because it clashed with OpenCATS). Licenses: server and dashboard AGPL-3.0 (`LICENSE`), SDKs Apache-2.0 (`sdk/LICENSE`). Status and plans: [roadmap](roadmap.md).

## Start here
- [Getting started](en/getting-started.md): from zero to your first sandbox purchase.
- [Connect an iOS app](en/connect-ios.md) · [Connect an Android app](en/connect-android.md)
- [Migrate from RevenueCat](en/migrating-from-revenuecat.md)
- **Coding agents:** [AGENTS.md](en/AGENTS.md) (how to operate the tool, which steps are human, how to know you are done), [llms.txt](llms.txt), [openapi.yaml](openapi.yaml).

## Reference
- [Architecture](en/architecture.md) · [API](en/api.md) · [Data model](en/data-model.md)
- [Apple](en/apple.md) · [Google Play](en/google.md) · [Webhooks](en/webhooks.md)
- [Security](en/security.md) · [Known limitations](en/limitations.md)
- [Roadmap](roadmap.md)

## Internal notes (Spanish)
These are the working notes of the project; they have not been translated yet.
- Server: [state and access](servidor/estado-y-acceso.md) · [events and metrics](servidor/eventos-y-metricas.md) · [running it](servidor/ejecucion.md)
- Dashboard: [architecture](panel/arquitectura.md) · [screens](panel/pantallas.md) · [brand and design](marca-y-diseno.md)
- SDK: [architecture](sdk/arquitectura.md) · [contract](sdk/contrato.md) · [publishing iOS](sdk/publicar-ios.md) · [publishing to Maven Central](sdk/publicar-maven.md) · [RevenueCat research](sdk/investigacion-revenuecat.md)
- iOS on a Mac: [full guide](ios-mac/README.md)
- Product: [decisions](decisiones.md) · [phase 0 spikes](fase-0-spikes.md) · [development](desarrollo.md) · [testing](pruebas.md)

## Repository layout
```
src/             server (Hono + TypeScript, no build step)
migrations/      SQL schema, the same for D1 and SQLite
test/            tests (node --test) and a fake-certificate generator
dashboard/       dashboard (React + Vite + Tailwind + ECharts)
sdk/             Kotlin Multiplatform core, Swift bridge, sample apps
scripts/         init, new-app, demo, build-xcframework, release-ios
certs/           Apple Root CA G3 (the real trust root)
brand/           mascot, cut-outs and image-generation scripts
spikes/          phase-0 technical experiments (reference, not production)
docs/            this documentation (English in docs/en/)
```

## Glossary
| Term | Meaning |
|---|---|
| App | A customer's app, with its iOS and Android parts. Equivalent to a RevenueCat *project* |
| Entitlement | What a purchase unlocks, for example `pro`. The name is up to you |
| Purchase | A subscription or a one-time payment, identified by `original_tx_id` (Apple: `originalTransactionId`; Google: purchase token) |
| Notification | Message sent by the store (Apple: App Store Server Notifications V2; Google: RTDN over Pub/Sub) |
| Reconciliation | Hourly task that recovers what the stores did not notify (`reconcile` in the code) |
| Sweep | Task that announces expirations that happened without a notification (`sweep`) |
| Renewal margin | Optional extra hours of access while a late renewal arrives |
| `pk_` / `sk_` | Public key (for the app) / secret key (for servers and the dashboard) |
