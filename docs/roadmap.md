# Roadmap

*English · [Español (más detalle)](hoja-de-ruta.md)* · Status on 16 December 2026

Purrchase is **pre-release**: the server, dashboard and both SDKs work end to end, you self-host it, and there is no managed service yet.

## Done
- **Server.** App Store and Google Play (subscriptions and one-time purchases), hourly reconciliation with both stores, import of existing subscribers, customer and admin API, encrypted store credentials, signed webhooks, failed-payment recovery and metrics. 116 automated tests.
- **Dashboard.** 8 screens, interactive charts (MRR, cohorts, churn risk), several apps in one place, English and Spanish.
- **SDKs.** Kotlin Multiplatform core with an Android bridge and a Swift bridge (Keychain storage).
  - Android/JVM/KMP: `io.github.danielhergil:purrchase-core:0.1.0` on Maven Central.
  - iOS: Swift Package Manager from [`purrchase-ios`](https://github.com/danielhergil/purrchase-ios) 0.1.0, listed on the Swift Package Index.
  - Verified with real sandbox purchases on an iPhone (buy, renew, restore) and real Google Play purchases with the earlier Android bridge.
- **Self-hosting.** Node, Docker, or Cloudflare Workers + D1, with a [getting-started guide](en/getting-started.md) and a guide for coding agents.
- **Open source.** AGPL-3.0 server and dashboard, Apache-2.0 SDK, DCO sign-off, community files, CI on every push.

## Next
- A real Google Play purchase with the new Android facade (so far only an emulator).
- A cold test: a coding agent with no context follows the guide to a first sandbox purchase; fix whatever it has to guess.
- CI for the SDKs (Linux, and macOS to publish the iOS package without a manual step).
- Android Keystore storage in the SDK.
- Trademark search for the name (TMview, EUIPO).
- Translate the remaining internal docs to English.

## On hold: a hosted service
We self-host today and might offer a managed Purrchase (flat monthly fee, never a percentage of your revenue). We will only build it if people want it: **[vote or comment on issue #6](https://github.com/danielhergil/purrchase/issues/6)**. It would need user accounts, plans and billing, a domain, terms of service, a privacy policy and a DPA.

## Later, if there is demand
- Flutter, React Native and Unity SDKs.
- Remote offerings and paywalls.
- Web purchases with Stripe, and payment recovery for them.
- Real-time Google notifications through Pub/Sub (today Google changes can take up to an hour to arrive, via reconciliation).
- Store-fee table, analytics export, a read-only MCP server, EU data hosting.
- Amazon, Paddle, SSO and audit logs.

Not planned: A/B experiments.

Known simplifications are listed in [limitations](en/limitations.md).
