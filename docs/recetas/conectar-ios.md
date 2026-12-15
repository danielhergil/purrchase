# Conectar una app de iOS

> English: [../en/connect-ios.md](../en/connect-ios.md)

Guía completa para hacerlo en un Mac, paso a paso: [ios-mac/README.md](../ios-mac/README.md).

Requisitos: app creada y configurada (ver [AGENTS.md](../AGENTS.md)), `pk_` de la app, un iPhone para la prueba final.

1. **Servidor.** `PATCH /v1/app {"apple_bundle_id":"<bundle>"}` y `PUT /v1/products/app_store/<productId> {"entitlements":["pro"]}`. Comprobación: `GET /v1/check` no marca `app_store.bundle_id` ni `products` como `missing`.
2. **Persona.** Sube el .p8 en el panel (o `PUT /v1/credentials/app_store`) y pega en App Store Connect la URL que da `GET /v1/check` en `app_store.notifications`. Comprobación: `app_store.credentials` pasa a `ok`.
3. **App.** Sin SDK todavía, el contrato es este (el SDK lo hará por ti): al iniciar sesión, `POST /v1/identify {app_user_id}` y guarda `account_token`; al comprar con StoreKit 2, pasa ese token como `appAccountToken`, envía `verificationResult.jwsRepresentation` a `POST /v1/purchases {store:"app_store", app_user_id, signed_transaction}` y solo después `transaction.finish()`. Para ver el acceso, `GET /v1/customers/:id`.

**Con el SDK.** Añade el paquete Swift `https://github.com/danielhergil/purrchase-ios` desde la versión `0.1.0` (Xcode, File, Add Package Dependencies, o `.package(url: "https://github.com/danielhergil/purrchase-ios", from: "0.1.0")`; producto `PurrchaseKit`; ver [sdk/publicar-ios](../sdk/publicar-ios.md)):

```swift
import PurrchaseKit

// al arrancar (App.init o application(_:didFinishLaunchingWithOptions:)); una clave sk_ lanza .configuration
try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://tu-servidor")!, finishTransactions: true)

let pro = try await Purrchase.shared.customerInfo().isActive("pro")   // acceso (caché de unos minutos; forceRefresh: true)
let (info, created) = try await Purrchase.shared.logIn("<tu id>")     // opcional: sin logIn el cliente es anónimo ($anon_…)
try await Purrchase.shared.logOut()

switch try await Purrchase.shared.purchase(product) {                 // compra, envía al servidor y termina la transacción
case .purchased(let info): print(info.isActive("pro"))
case .userCancelled, .pending: break
}
try await Purrchase.shared.restorePurchases()                         // botón "Restaurar compras" (aplica la política de traspaso)
```

- `finishTransactions: true` si la app compra solo con `purchase(_:)`: el SDK termina también las renovaciones que llegan por `Transaction.updates`. Mientras quede una transacción sin terminar de un producto, StoreKit 2 la devuelve en vez de comprar; `purchase(_:)` envía y termina antes las pendientes de ese producto, y da error si StoreKit devuelve una transacción anterior que ya no da acceso.
- **Modo observador** (la app ya compra y termina transacciones, renovaciones incluidas; `finishTransactions: false`, el valor por defecto): basta con pasar el token de cuenta al comprar, `product.purchase(options: [.appAccountToken(try await Purrchase.shared.appAccountToken())])`.
- En los dos modos el SDK sincroniza solo al configurar, al volver a primer plano y con cada `Transaction.updates`, sin quitar nunca una compra a otro cliente (`syncPurchases()`).
- El estado (id anónimo, sesión, cola de compras) va en el Keychain y sobrevive a reinstalar la app.
- Errores: `PurrchaseError` con `code` (`.network`, `.receiptAlreadyInUse`…), `hint` (qué hacer) e `isRetryable`.

Estado (14/12/2026): **probado en un iPhone 8 (iOS 16.7) con compras de sandbox reales**, primero con el núcleo a mano (compra, avisos de Apple, renovación y restauración) y después con el paquete y la fachada `Purrchase` (compra con `purchase(_:)`). La versión `0.1.0` está publicada en su propio repositorio, [purrchase-ios](https://github.com/danielhergil/purrchase-ios) (Apache-2.0, 15/12/2026): un proyecto nuevo y vacío la añadió por URL y compiló para simulador y para iPhone.
4. **Probar** una compra de sandbox en un iPhone. Comprobación: `GET /v1/check` marca `sdk.first_purchase` como `ok` y `GET /v1/customers/:id` trae el acceso. Las compras con StoreKit local de Xcode no las firma Apple y se rechazan.
