<div align="center">

<img src="dashboard/public/hero-sentado.png" alt="Purrchase mascot, an orange cat" width="170">

# Purrchase

**In-app subscriptions without renting out your business.**<br>
An open source alternative to RevenueCat: self-host it today; a hosted version if there is demand.

[![Server: AGPL-3.0](https://img.shields.io/badge/server-AGPL--3.0-c2410c)](LICENSE)
[![SDK: Apache-2.0](https://img.shields.io/badge/SDK-Apache--2.0-15803d)](sdk/LICENSE)
[![Status: pre-release](https://img.shields.io/badge/status-pre--release-b45309)](docs/roadmap.md)
[![Node 22](https://img.shields.io/badge/node-22%2B-339933)](docs/en/getting-started.md)
[![Kotlin Multiplatform](https://img.shields.io/badge/SDK-Kotlin%20Multiplatform%20%2B%20Swift-7f52ff)](docs/sdk/arquitectura.md)
[![Swift versions](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dswift-versions)](https://swiftpackageindex.com/danielhergil/purrchase-ios)
[![Platforms](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dplatforms)](https://swiftpackageindex.com/danielhergil/purrchase-ios)

**English** · [Español](README.es.md)

[Get started](docs/en/getting-started.md) · [iOS](docs/en/connect-ios.md) · [Android](docs/en/connect-android.md) · [For coding agents](docs/en/AGENTS.md) · [Docs](docs/README.md) · [Roadmap](docs/roadmap.md)

</div>

---

You sell subscriptions through the App Store and Google Play. Purrchase receives those purchases, **verifies them with the store**, works out what access each customer has and tells your app: `pro = true` or `false`. You stop writing (and maintaining) the least rewarding part of a paid app: renewals, billing retries, refunds, plan changes, restoring purchases, store notifications that arrive late or never.

```swift
// iOS: three lines and your app knows who is paying
try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://your-server")!)
let pro = try await Purrchase.shared.customerInfo().isActive("pro")
```

```kotlin
// Android: the same API
Purrchase.configure(context, apiKey = "pk_…", serverUrl = "https://your-server")
val pro = Purrchase.shared.customerInfo().isActive("pro")
```

## Why it exists

- **Your data is yours.** Self-host it and your customers, revenue and store credentials live on your infrastructure. Full export at any time.
- **No lock-in.** AGPL server, Apache-2.0 SDK, an OpenAPI-documented API. If you leave, you take everything with you; if you are coming from RevenueCat, there is a [migration guide](docs/en/migrating-from-revenuecat.md) and an [importer](docs/en/api.md).
- **Predictable pricing.** Self-hosted is free. If we also offer a managed service ([vote here](https://github.com/danielhergil/purrchase/issues/6)), it will be flat-fee, not a percentage of your revenue.
- **Built for coding agents.** Everything is driven by API, and a guide lets Claude Code, Codex or Cursor integrate and verify it for you ([`docs/en/AGENTS.md`](docs/en/AGENTS.md)).

## How it works

```mermaid
flowchart LR
  subgraph app["Your app"]
    SDK["Purrchase SDK<br/>iOS · Android"]
  end
  subgraph stores["Stores"]
    A["App Store"]
    G["Google Play"]
  end
  S["<b>Purrchase server</b><br/>verifies · decides access<br/>reconciles hourly"]
  W["Your backend<br/>(signed webhooks)"]
  P["Web dashboard"]

  SDK -- "purchase" --> S
  A -- "signed notifications" --> S
  G -- "notifications" --> S
  S -- "queries and audits" --> A
  S -- "queries and audits" --> G
  S -- "pro = true" --> SDK
  S --> W
  S --> P
```

Two paths, one source of truth. The SDK reports each purchase as it happens; the stores notify on their own; and an **hourly reconciliation** asks the stores in case a notification got lost. Every purchase is cryptographically verified (Apple's signature, Google's API) before it grants access, and repeating one has no effect.

## The dashboard

<p align="center"><img src="docs/img/panel-overview.jpg" alt="Dashboard overview: MRR, active subscriptions, base map and daily activity" width="100%"></p>

<table>
<tr>
<td width="50%"><img src="docs/img/panel-customers.jpg" alt="Customers: search and the state of each subscription"></td>
<td width="50%"><img src="docs/img/panel-payments.jpg" alt="Failed payments: recovered, lost and money by currency"></td>
</tr>
</table>

*Screenshots from the demo (`npm run demo`), with invented data. The dashboard speaks English and Spanish (switch in the sign-in page or the account menu; it follows your browser by default).*

## What's included

| | |
|---|---|
| **Stores** | App Store (V2 notifications with signature verification, subscription status API) and Google Play (subscriptions, one-time purchases, voided purchases, plan changes) |
| **Access** | Real states: active, grace period, billing retry, cancelled, expired, revoked. Entitlements (`pro`) linked to products from both stores |
| **Identity** | Anonymous customers, `logIn` that merges history, a transfer policy between accounts, and an account token so notifications reach the right customer |
| **Reliability** | Idempotent writes, guaranteed event ordering, a purchase queue in the SDK, reconciliation with the stores, sandbox kept apart from production |
| **Integration** | Signed outgoing webhooks with retries and a delivery log, a customer API with ETag, data export, an importer for existing subscribers |
| **Billing** | Failed-payment detection with a recovery link, and recovered / lost money metrics per currency |
| **Dashboard** | Overview, customers, events and webhooks, failed payments, products and settings; MRR, renewals, risk and cohorts; several apps |
| **Security** | Store credentials encrypted (AES-256-GCM), separate public and secret keys, the server never returns secrets, strict dashboard headers |
| **Operations** | One process: Node + SQLite, Docker, or Cloudflare Workers + D1. 115 automated tests |
| **SDK** | Kotlin Multiplatform core with native bridges (Play Billing and StoreKit 2), observer mode for apps that already handle purchases themselves, state kept in the Keychain on iOS |

## Try it in 5 minutes

```sh
git clone https://github.com/<owner>/purrchase && cd purrchase
node scripts/init.mjs                      # fresh secrets in .env
docker compose up -d --build               # without Docker: see docs/en/getting-started.md
node scripts/new-app.mjs "My app"          # prints your pk_ and sk_
```

Dashboard at `http://localhost:8080/panel/` (sign in with the `sk_`). The full guide, up to your first sandbox purchase, is **[docs/en/getting-started.md](docs/en/getting-started.md)**.

## Integrate your app

| Platform | Guide | Requirements |
|---|---|---|
| iOS (Swift, StoreKit 2) | [connect-ios](docs/en/connect-ios.md) | iOS 15 or later |
| Android (Kotlin, Play Billing 8) | [connect-android](docs/en/connect-android.md) | minSdk 24 |

If your app already handles purchases itself, use **observer mode**: the SDK only reads what the user owns and leaves your purchase flow alone.

## For coding agents

Purrchase can be driven entirely through its API, and it tells you what it is missing:

```sh
curl -H "Authorization: Bearer $SK" https://your-server/v1/check
# → every item as ok | missing | recommended, with the exact call to fix it
```

[`docs/en/AGENTS.md`](docs/en/AGENTS.md) explains the order of work and which steps only a person can do (Apple and Google accounts); [`docs/llms.txt`](docs/llms.txt) and [`docs/openapi.yaml`](docs/openapi.yaml) are the machine-readable reference.

## Compared with RevenueCat

Honesty first: RevenueCat has years of head start. This is where things stand today.

| | Purrchase | RevenueCat |
|---|:-:|:-:|
| Open source and self-hostable | ✅ | ❌ |
| Data and credentials on your infrastructure | ✅ | ❌ |
| App Store and Google Play | ✅ | ✅ |
| Webhooks, export, importer | ✅ | ✅ |
| Dashboard with MRR, cohorts and failed payments | ✅ | ✅ |
| iOS and Android SDKs | ✅ | ✅ |
| Flutter, React Native, Unity SDKs | ⏳ | ✅ |
| Remote offerings and paywalls | ⏳ | ✅ |
| Web purchases (Stripe) | ⏳ | ✅ |
| A/B experiments | ❌ | ✅ |
| Managed service with sign-up ([interested?](https://github.com/danielhergil/purrchase/issues/6)) | ⏳ | ✅ |

✅ done · ⏳ planned, see the [roadmap](docs/roadmap.md) · ❌ not planned for now

## Status

**Pre-release.** The server, the dashboard and both SDKs work end to end with real sandbox purchases on an iPhone and real Google Play purchases on Android. The SDKs are published: Android/JVM/KMP as `io.github.danielhergil:purrchase-core:0.1.0` on Maven Central, and iOS through Swift Package Manager from [`purrchase-ios`](https://github.com/danielhergil/purrchase-ios). There is no managed service with sign-up yet ([tell us if you want one](https://github.com/danielhergil/purrchase/issues/6)), and Google's real-time notifications (Pub/Sub) are parked (up to one hour of delay). The plan is in the [roadmap](docs/roadmap.md) and the deliberate simplifications in [`docs/en/limitations.md`](docs/en/limitations.md).

## Repository layout

```
src/          server (Hono + TypeScript): API, verification, reconciliation, webhooks
dashboard/    web dashboard (React, Tailwind, ECharts)
sdk/          SDK: Kotlin Multiplatform core, Swift bridge, sample apps
migrations/   SQL schema (D1 / SQLite), applied automatically on start
docs/         documentation (English: docs/README.md and docs/en/; Spanish: docs/README.es.md)
scripts/      init, new-app, demo, build-xcframework
test/         115 server tests
```

## Documentation

English: [Getting started](docs/en/getting-started.md) · [iOS](docs/en/connect-ios.md) · [Android](docs/en/connect-android.md) · [Agent guide](docs/en/AGENTS.md).
More in English: [architecture](docs/en/architecture.md) · [API](docs/en/api.md) · [data model](docs/en/data-model.md) · [Apple](docs/en/apple.md) · [Google Play](docs/en/google.md) · [webhooks](docs/en/webhooks.md) · [security](docs/en/security.md) · [migrating from RevenueCat](docs/en/migrating-from-revenuecat.md) · [known limitations](docs/en/limitations.md). The [roadmap](docs/roadmap.md) and the [docs index](docs/README.md) are in English; the internal design notes are still in Spanish. The API reference ([`openapi.yaml`](docs/openapi.yaml)) and every server error message are in English.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately ([SECURITY.md](SECURITY.md)).

## License

- **Server and dashboard** (`src/`, `dashboard/`, `migrations/`): [AGPL-3.0](LICENSE). Use and self-host it freely; if you offer it as a service, publish your changes.
- **SDK** (`sdk/`): [Apache-2.0](sdk/LICENSE), so you can put it in your app without your own code becoming subject to the AGPL.

*Purrchase is an independent project, not affiliated with RevenueCat, Apple or Google. Trademarks belong to their owners.*
