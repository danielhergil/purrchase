# Contributing to Purrchase

Thanks for helping! Purrchase is an open-source alternative to RevenueCat: a server (`src/`), a dashboard (`dashboard/`), a Kotlin Multiplatform SDK (`sdk/`) and docs (`docs/`).

## Before you start
- **Bug or idea?** Open an issue first for anything bigger than a typo, so we can agree on the approach before you write code.
- **Security problem?** Do not open an issue: see [SECURITY.md](SECURITY.md).

## Set up and check
```bash
npm install
npm run check        # types, server tests, dashboard types (Node 22+)
```
SDK: `cd sdk && ./gradlew :purrchase-core:jvmTest` (needs Node for the test server).
Dashboard in the browser: `npm run demo` (invented data).

## Pull requests
- Keep them small and focused; add or update a test when behavior changes.
- `npm run check` must pass.
- Dashboard text goes through `t("…")` (Spanish source string) with an English entry in `dashboard/src/en.ts`; a test fails if one is missing.
- Docs are English first (`docs/en/`, README); Spanish versions live next to them. If you change a guide, change both or say which one is left.
- Never commit secrets: `sk_` keys, `.p8` files, `.env`, `ADMIN_TOKEN`, keystores. Use made-up values in examples and tests.

## Licensing and sign-off
Contributions are licensed like the part they touch: **AGPL-3.0** for the server and dashboard (`LICENSE`), **Apache-2.0** for the SDK (`sdk/LICENSE`).
We use the [Developer Certificate of Origin](https://developercertificate.org/): sign every commit with `git commit -s` to confirm you have the right to submit it.

## Conduct
Be kind. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

---

## Español
Gracias por ayudar. Abre antes una incidencia para cambios grandes (no para erratas); `npm install && npm run check` debe pasar (Node 22+); SDK: `cd sdk && ./gradlew :purrchase-core:jvmTest`. Pull requests pequeños y con prueba si cambia el comportamiento. El texto del panel va por `t("…")` (cadena en español) con su entrada en inglés en `dashboard/src/en.ts`. La documentación se mantiene en inglés y español: si cambias una guía, cambia las dos o indica cuál queda pendiente. Nunca subas secretos (`sk_`, `.p8`, `.env`, `ADMIN_TOKEN`, keystores). Las contribuciones tienen la licencia de la parte que tocan (AGPL-3.0 servidor y panel, Apache-2.0 SDK) y se firman con `git commit -s` (DCO). Vulnerabilidades: [SECURITY.md](SECURITY.md), nunca en una incidencia pública.
