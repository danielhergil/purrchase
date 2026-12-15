# Conectar una app de Android

> English: [../en/connect-android.md](../en/connect-android.md)

Requisitos: app creada y configurada (ver [AGENTS.md](../AGENTS.md)), `pk_` de la app.

1. **Servidor.** `PATCH /v1/app {"google_package_name":"<paquete>"}` y `PUT /v1/products/google_play/<productId> {"entitlements":["pro"]}`. Comprobación: `GET /v1/check` sin `missing` en Google.
2. **Persona.** Crea la cuenta de servicio en Google Cloud, dale acceso en Play Console y sube su JSON (`PUT /v1/credentials/google_play`); la respuesta trae `google_push_path`, que se configura como destino push de la suscripción Pub/Sub. Detalle: [servidor/google.md](../servidor/google.md). Comprobación: `google_play.credentials` en `ok`.
3. **App.** Al iniciar sesión, `POST /v1/identify {app_user_id}` y guarda `account_token`; al comprar con Play Billing, pásalo como `obfuscatedAccountId`; envía el `purchaseToken` a `POST /v1/purchases {store:"google_play", app_user_id, purchase_token, kind:"subscription"|"product", product_id}` y solo después confirma la compra (`acknowledge`).

**Con el SDK (Android, modo observador):** la app sigue comprando como hasta ahora. Dependencia (Maven local mientras no se publique en un registro: `./gradlew :purrchase-core:publishToMavenLocal` desde `sdk/`, y `mavenLocal()` en los repositorios de tu app):

```kotlin
implementation("io.github.danielhergil:purrchase-core:0.1.0")   // Play Billing 8 en tu app; compilado con Kotlin 2.4.10 (un compilador más antiguo puede no leer las librerías de iOS/KMP)
```

Misma API que en iOS ([conectar-ios](conectar-ios.md)), con las formas propias de Kotlin (funciones `suspend`):

```kotlin
import purrchase.sdk.Purrchase
import purrchase.sdk.PurchaseResult

// al arrancar (Application.onCreate); una clave sk_ lanza PurrchaseException (ConfigurationError)
Purrchase.configure(context, apiKey = "pk_…", serverUrl = "https://tu-servidor", finishTransactions = true)

val pro = Purrchase.shared.customerInfo().isActive("pro")          // acceso (caché de unos minutos; forceRefresh = true)
val (info, created) = Purrchase.shared.logIn("<tu id>")           // opcional: sin logIn el cliente es anónimo ($anon_…)
Purrchase.shared.logOut()

val product = Purrchase.shared.products(listOf("pro_monthly")).first()   // ProductDetails de Play
when (val r = Purrchase.shared.purchase(activity, product)) {           // compra, envía al servidor y confirma la compra
    is PurchaseResult.Purchased -> r.customerInfo.isActive("pro")
    PurchaseResult.UserCancelled, PurchaseResult.Pending -> {}
}
Purrchase.shared.restorePurchases()                                // botón "Restaurar compras" (aplica la política de traspaso)
```

- `finishTransactions = true` si la app compra solo con `purchase(...)`: el SDK confirma (acknowledge) también las compras que Play entrega por su cuenta. El servidor confirma además todas las que procesa.
- **Modo observador** (la app compra con su propio `BillingClient` y confirma ella; `finishTransactions = false`, el valor por defecto): pasa `setObfuscatedAccountId(Purrchase.shared.appAccountToken())` al comprar.
- En los dos modos el SDK sincroniza solo al configurar y al volver a primer plano, sin quitar nunca una compra a otro cliente (`syncPurchases()`). Si un envío falla por red, la compra queda en cola y se reenvía en la siguiente llamada.
- Errores: `PurrchaseException` con `code` (`NetworkError`, `ReceiptAlreadyInUse`…), `hint` y `retryable`.

Estado (14/12/2026): la integración anterior (cliente del núcleo y sincronización a mano) está **probada con compras reales de Google Play** (compra, renovación y restauración), y el artefacto publicado en Maven local se comprobó compilando `sdk/sample` contra él (`-PsubsFromMaven`). La fachada `Purrchase` está probada en un emulador contra el servidor de pruebas (configuración, identidad, cliente, errores y cierre de sesión); **falta una compra real con `purchase(...)` en un móvil** con la app instalada desde una pista de pruebas. Falta cifrar el almacenamiento (Keystore).
4. **Probar** con una cuenta de pruebas de licencia. Comprobación: `sdk.first_purchase` en `ok`.
