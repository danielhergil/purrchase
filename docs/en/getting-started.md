# Getting started: from zero to your first sandbox purchase

> Español: [../empezar.md](../empezar.md)

For anyone self-hosting Purrchase who does not know the project. If you are a coding agent, do what is marked for "you" and ask the person for what is marked **person**. Time: about 15 minutes to get the server running and the app created; the stores take as long as their consoles take.

You need Node 22.12 or later (or Docker), and a public HTTPS URL once you want to receive Apple and Google notifications (a proxy such as Caddy in front; you do not need it to try things locally).

## 1. Start the server

```sh
git clone https://github.com/<owner>/purrchase && cd purrchase   # if you already have the repository, just enter the folder
node scripts/init.mjs            # creates .env with a fresh ADMIN_TOKEN and CREDENTIALS_KEY
```

Keep a copy of `.env`: without `CREDENTIALS_KEY` the stored store credentials cannot be decrypted, and whoever has `ADMIN_TOKEN` can create apps.

With Docker:

```sh
docker compose up -d --build     # serves on http://localhost:8080
```

Without Docker:

```sh
npm install && npm run build:panel
node --env-file=.env --experimental-strip-types --no-warnings src/node.ts
```

The server stays in the foreground (stop it with Ctrl+C; to keep it running in the background use Docker or a manager such as systemd or pm2). It listens on `127.0.0.1:8080`; change that with the `HOST` and `PORT` variables (in Docker it already listens on every interface).

Check (from another terminal): `curl http://localhost:8080/v1/check` answers `401` (it asks for a key), and `http://localhost:8080/panel/` shows the sign-in screen.

For Cloudflare Workers instead of Docker (Spanish): [../servidor/ejecucion.md](../servidor/ejecucion.md).

## 2. Create your app

```sh
node scripts/new-app.mjs "My app" com.yourcompany.app     # iOS bundle id (optional)
```

With the server running, the script reads `ADMIN_TOKEN` from `.env` and uses `http://localhost:8080` by default. It prints three lines:

```
app:  app_…
pk_:  pk_…   (goes inside your app)
sk_:  sk_…   (secret: manage the app and sign in to the dashboard)
```

Copy what comes **after** the label (`pk_:` and `sk_:` are labels; the key starts at the second `pk_`/`sk_`). **They are not shown again**: keep them in your secrets manager, never in your app's repository or code. With another server: `node scripts/new-app.mjs "My app" com.yourcompany.app https://your-server`.

## 3. Say what you sell

The bundle id you passed in step 2 is already saved; this step adds the Android package (or the bundle id, if you did not pass one) and links the products.

In bash (Git Bash, macOS, Linux):

```sh
export B=http://localhost:8080 SK=sk_…        # your sk_
curl -X PATCH $B/v1/app -H "Authorization: Bearer $SK" -H "content-type: application/json" \
  -d '{"apple_bundle_id":"com.yourcompany.app","google_package_name":"com.yourcompany.app"}'
curl -X PUT $B/v1/products/app_store/pro_monthly -H "Authorization: Bearer $SK" -H "content-type: application/json" -d '{"entitlements":["pro"]}'
curl -X PUT $B/v1/products/google_play/pro_monthly -H "Authorization: Bearer $SK" -H "content-type: application/json" -d '{"entitlements":["pro"]}'
```

In PowerShell: `$env:B="http://localhost:8080"; $env:SK="sk_…"` and `curl.exe` instead of `curl` (PowerShell's `curl` is a different command); or use Git Bash.

The product is the identifier you create in each store and it **must match letter for letter** the one in App Store Connect and Play Console (if it does not, the purchase arrives but grants no access); the entitlement (`pro`) is what your app will ask about. An entitlement can come from several products.

## 4. The stores (person)

Only a person with the accounts can do this. Each guide details it with checks:

- **Apple** (Spanish): [../ios-mac/README.md](../ios-mac/README.md), section 5. In short: App ID, app and subscription in App Store Connect, a sandbox tester, the "In-App Purchase" .p8 key uploaded in the dashboard (Settings) with its Key ID and Issuer ID, and the notifications URL that `GET /v1/check` gives in `app_store.notifications`.
- **Google:** [../servidor/google.md](../servidor/google.md) (Spanish) and [connect-android.md](connect-android.md). In short: an active subscription and base plan in Play Console, your account as a licence tester, a Google Cloud service account invited in Play Console and its JSON uploaded in the dashboard. Real-time notifications (Pub/Sub) are optional: without them the server learns of changes up to an hour late.

Meanwhile, see what is missing:

```sh
curl -s -H "Authorization: Bearer $SK" $B/v1/check
```

Each item comes out `ok`, `missing` or `recommended`, with the exact call or step in `fix`. `ok: true` in the response means **nothing is `missing`** (nothing prevents you from starting), not that everything is done: the `recommended` items (store credentials, notifications, first purchase) are steps still to do. To see the right notifications URL, call `/v1/check` through the public URL (the one Apple will use), not `localhost`: the server builds it from the address you reach it at.

## 5. Your app

With the `pk_` and your server's URL:

- **iOS:** [connect-ios.md](connect-ios.md) (Swift package `PurrchaseKit`).
- **Android:** [connect-android.md](connect-android.md) (`purrchase-core`).

The API is the same on both: `configure`, `customerInfo().isActive("pro")`, `purchase`, `restorePurchases`.

iOS: add the Swift package by URL, `https://github.com/danielhergil/purrchase-ios`, from version `0.1.0` (Xcode, File, Add Package Dependencies; product `PurrchaseKit`). Android, until it is on Maven Central: `cd sdk && ./gradlew :purrchase-core:publishToMavenLocal`.

## 6. The test

**Person:** buy on a real device with a test account (a sandbox tester on iOS, a licence tester on Android). Purchases made with Xcode's local StoreKit are not signed by Apple and the server rejects them.

Then:

```sh
curl -s -H "Authorization: Bearer $SK" $B/v1/check                      # sdk.first_purchase is ok
curl -s -H "Authorization: Bearer $SK" $B/v1/customers/<user id>        # the pro entitlement is active
```

In the dashboard, switch the selector to **"Pruebas (sandbox)"** (the test environment): test purchases do not show under Production.

You are done when `sdk.first_purchase` is `ok` (and `ok: true`). Before that, `ok: true` only says nothing prevents you from starting.

## If something fails

Every error carries `{error, hint}`: read the `hint`. The most common store failures are in each store's guide (failure tables, in Spanish). Full API reference: [../api.md](../api.md) (Spanish) and [../openapi.yaml](../openapi.yaml).
