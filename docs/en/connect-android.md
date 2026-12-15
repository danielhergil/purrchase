# Connect an Android app

> Español: [../recetas/conectar-android.md](../recetas/conectar-android.md)

Requirements: the app created and configured (see [AGENTS.md](AGENTS.md)), the app's `pk_` key.

1. **Server.** `PATCH /v1/app {"google_package_name":"<package>"}` and `PUT /v1/products/google_play/<productId> {"entitlements":["pro"]}`. Check: `GET /v1/check` shows nothing `missing` for Google.
2. **Person.** Create the service account in Google Cloud, give it access in Play Console and upload its JSON (`PUT /v1/credentials/google_play`); the response carries `google_push_path`, which is configured as the push destination of the Pub/Sub subscription (optional: without it the server learns of changes up to an hour late). Details (Spanish): [../servidor/google.md](../servidor/google.md). Check: `google_play.credentials` is `ok`.
3. **App.** Dependency (Maven local until it is published to a registry: `./gradlew :purrchase-core:publishToMavenLocal` from `sdk/`, and `mavenLocal()` in your app's repositories):

```kotlin
implementation("io.github.danielhergil:purrchase-core:0.1.0")   // Play Billing 8 in your app; built with Kotlin 2.4.10 (an older compiler may not read the iOS/KMP libraries)
```

Same API as on iOS ([connect-ios](connect-ios.md)), in Kotlin's shape (`suspend` functions):

```kotlin
import purrchase.sdk.Purrchase
import purrchase.sdk.PurchaseResult

// at launch (Application.onCreate); an sk_ key throws PurrchaseException (ConfigurationError)
Purrchase.configure(context, apiKey = "pk_…", serverUrl = "https://your-server", finishTransactions = true)

val pro = Purrchase.shared.customerInfo().isActive("pro")          // access (cached for a few minutes; forceRefresh = true)
val (info, created) = Purrchase.shared.logIn("<your id>")          // optional: without logIn the customer is anonymous ($anon_…)
Purrchase.shared.logOut()

val product = Purrchase.shared.products(listOf("pro_monthly")).first()   // Play's ProductDetails
when (val r = Purrchase.shared.purchase(activity, product)) {           // buys, reports to the server and acknowledges the purchase
    is PurchaseResult.Purchased -> r.customerInfo.isActive("pro")
    PurchaseResult.UserCancelled, PurchaseResult.Pending -> {}
}
Purrchase.shared.restorePurchases()                                // "Restore purchases" button (applies the transfer policy)
```

- `finishTransactions = true` if the app buys only through `purchase(...)`: the SDK also acknowledges purchases that Play delivers on its own. The server additionally acknowledges every purchase it processes.
- **Observer mode** (the app buys with its own `BillingClient` and acknowledges itself; `finishTransactions = false`, the default): pass `setObfuscatedAccountId(Purrchase.shared.appAccountToken())` when buying.
- In both modes the SDK syncs on its own at configure time and when the app returns to the foreground, never taking a purchase away from another customer (`syncPurchases()`). If a report fails because of the network, the purchase stays queued and is resent on the next call.
- Errors: `PurrchaseException` with `code` (`NetworkError`, `ReceiptAlreadyInUse`…), `hint` and `retryable`.

Status (14/12/2026): the earlier integration (core client and hand-wired sync) is **tested with real Google Play purchases** (purchase, renewal and restore), and the artifact published to Maven local was checked by compiling `sdk/sample` against it (`-PsubsFromMaven`). The `Purrchase` facade is tested on an emulator against the test server (configuration, identity, client, errors and sign-out); **a real purchase through `purchase(...)` on a phone is still to do**, with the app installed from a testing track. Storage encryption (Keystore) is still to do.

4. **Test** with a licence-testing account. Check: `sdk.first_purchase` is `ok`.
