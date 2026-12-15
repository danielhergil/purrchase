# Connect an iOS app

> Español: [../recetas/conectar-ios.md](../recetas/conectar-ios.md) · Step-by-step on a Mac, including every human step (Spanish): [../ios-mac/README.md](../ios-mac/README.md)

Requirements: the app created and configured (see [AGENTS.md](AGENTS.md)), the app's `pk_` key, and an iPhone for the final test.

1. **Server.** `PATCH /v1/app {"apple_bundle_id":"<bundle>"}` and `PUT /v1/products/app_store/<productId> {"entitlements":["pro"]}`. Check: `GET /v1/check` does not mark `app_store.bundle_id` or `products` as `missing`.
2. **Person.** Upload the .p8 in the dashboard (or `PUT /v1/credentials/app_store`) and paste into App Store Connect the URL that `GET /v1/check` gives in `app_store.notifications`. Check: `app_store.credentials` becomes `ok`.
3. **App.** Add the Swift package `https://github.com/danielhergil/purrchase-ios` from version `0.1.0` (Xcode, File, Add Package Dependencies, or `.package(url: "https://github.com/danielhergil/purrchase-ios", from: "0.1.0")`; product `PurrchaseKit`; see [publishing the iOS SDK](../sdk/publicar-ios.md), Spanish):

```swift
import PurrchaseKit

// at launch (App.init or application(_:didFinishLaunchingWithOptions:)); an sk_ key throws .configuration
try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://your-server")!, finishTransactions: true)

let pro = try await Purrchase.shared.customerInfo().isActive("pro")   // access (cached for a few minutes; forceRefresh: true)
let (info, created) = try await Purrchase.shared.logIn("<your id>")   // optional: without logIn the customer is anonymous ($anon_…)
try await Purrchase.shared.logOut()

switch try await Purrchase.shared.purchase(product) {                 // buys, reports to the server and finishes the transaction
case .purchased(let info): print(info.isActive("pro"))
case .userCancelled, .pending: break
}
try await Purrchase.shared.restorePurchases()                         // "Restore purchases" button (applies the transfer policy)
```

- `finishTransactions: true` if the app buys only through `purchase(_:)`: the SDK also finishes renewals that arrive through `Transaction.updates`. While a product has an unfinished transaction, StoreKit 2 returns it instead of buying; `purchase(_:)` reports and finishes that product's pending ones first, and throws if StoreKit returns an earlier transaction that no longer grants access.
- **Observer mode** (the app already buys and finishes transactions, renewals included; `finishTransactions: false`, the default): just pass the account token when buying, `product.purchase(options: [.appAccountToken(try await Purrchase.shared.appAccountToken())])`.
- In both modes the SDK syncs on its own at configure time, when the app returns to the foreground and on every `Transaction.updates`, never taking a purchase away from another customer (`syncPurchases()`).
- State (anonymous id, session, purchase queue) is kept in the Keychain and survives reinstalling the app.
- Errors: `PurrchaseError` with `code` (`.network`, `.receiptAlreadyInUse`…), `hint` (what to do) and `isRetryable`.

Status (14/12/2026): **tested on an iPhone 8 (iOS 16.7) with real sandbox purchases**, first with the core wired by hand (purchase, Apple notifications, renewal and restore) and then with the package and the `Purrchase` facade (purchase through `purchase(_:)`). Version `0.1.0` is published in its own repository, [purrchase-ios](https://github.com/danielhergil/purrchase-ios) (Apache-2.0, 15/12/2026): a new empty project added it by URL and built for simulator and device.

4. **Test** a sandbox purchase on an iPhone. Check: `GET /v1/check` marks `sdk.first_purchase` as `ok` and `GET /v1/customers/:id` returns the access. Purchases made with Xcode's local StoreKit are not signed by Apple and are rejected.
