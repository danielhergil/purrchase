# Guide for coding agents

> Español: [../AGENTS.md](../AGENTS.md)

This tool can be driven entirely through its API. This guide says how, what only a person can do, and how to know you are done.

## Rules

1. **Authentication:** `Authorization: Bearer <key>`. `sk_…` to manage, `pk_…` only inside the app. **Never put an `sk_` key in an app's code or in a repository.**
2. **Errors:** every error carries `{ "error", "hint" }`. Read `hint` before retrying.
3. **Verify:** `GET /v1/check` (with `sk_`) says what is missing and gives the exact call to fix it. You are done when it returns `ok: true` **and** `sdk.first_purchase` is `ok`.
4. **Reference:** [openapi.yaml](../openapi.yaml) (English) and [api.md](../api.md) (Spanish).
5. **Retries:** `503` and network errors are retried; `4xx` are not. Repeating an already-recorded purchase is safe.

## Order of work

1. **Create the app** (only whoever operates the server, with `ADMIN_TOKEN`): `node scripts/new-app.mjs "My app"` or `POST /v1/admin/apps`. The keys are shown once; keep them in a secrets manager, not in the repository.
2. **Configure** with `sk_`: `PATCH /v1/app` (bundle id or package name, `transfer_policy`), `PUT /v1/products/:store/:productId` (product → entitlement), `POST /v1/keys {"kind":"pk"}` (the app's key).
3. **Integrate the SDK** in the app with the `pk_`: [iOS](connect-ios.md), [Android](connect-android.md).
4. **Verify** with `GET /v1/check`.

New to the project? Start with [getting-started.md](getting-started.md).

## What only a person can do

| Step | Where |
|---|---|
| Upload the .p8 key (`PUT /v1/credentials/app_store`) | they create it in App Store Connect; you must not read it or paste it into chats |
| Paste the notifications URL (given by `/v1/check`) | App Store Connect, app information |
| Create the Google service account and upload its JSON | Google Cloud and Play Console |
| Create the products | App Store Connect and Play Console |
| A sandbox purchase on a real device | an iPhone or an Android phone |

If one of these steps is missing, say so and ask the person to do it; do not fake it. `GET /v1/check` marks each as `recommended` or `missing`.

## What the API does not offer

- There is no endpoint to list keys; they can be created and deleted, but not enumerated.
- Creating the app requires the operator's `ADMIN_TOKEN`.
