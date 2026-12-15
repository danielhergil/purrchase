# SDK: arquitectura

Decisión (11/12/2026): la app del autor está hecha con **Kotlin Multiplatform** para la lógica compartida y, encima, Android y Swift nativos para cada plataforma. El SDK sigue esa forma. Investigación previa: [investigacion-revenuecat.md](investigacion-revenuecat.md).

## Capas

1. **Contrato** (`docs/sdk/contrato.md`, `conformidad.json`): endpoints, errores, reglas de identidad y pruebas de conformidad en JSON. Es la fuente de verdad; cualquier cliente (KMP, web, Flutter) lo cumple.
2. **Núcleo en Kotlin Multiplatform** (`commonMain`): configuración, identidad (anónimo, `logIn`, `logOut`), cliente HTTP (Ktor), caché con ETag, cola duradera de compras, atributos, modelos (`CustomerInfo`, `EntitlementInfo`), errores y registro de logs. Sin dependencias de tienda.
3. **Puente de tienda**, una interfaz `StoreBridge` en el núcleo con dos implementaciones:
   - **Android** (`androidMain`, Kotlin): Play Billing.
   - **iOS** (Swift): StoreKit 2. StoreKit 2 es solo de Swift y Kotlin/Native no lo puede llamar directamente, así que esta parte se escribe en Swift y se pasa al núcleo como una implementación de `StoreBridge`.
4. **Almacén seguro**, `expect/actual`: Keychain en iOS, Keystore más Block Store en Android. Guarda el ID anónimo y la cola.
5. **Fachada nativa**: un paquete Swift (SwiftPM, sobre un XCFramework del núcleo) y un AAR para Android, con la API que describe `investigacion-revenuecat.md` (`configure`, `logIn`, `logOut`, `customerInfo`, `purchase`, `restore`, `sync`, atributos).

## Reglas de diseño

- **Compra:** el puente compra, el núcleo registra en el servidor y solo entonces el puente termina o reconoce la transacción. Si el registro falla, la transacción queda pendiente en la cola y se reintenta.
- **Idempotencia:** repetir una compra ya registrada no tiene efecto (`POST /v1/purchases` ya lo garantiza).
- **Modo observador:** la app puede seguir comprando como hoy y el SDK solo observa (`Transaction.updates` y `currentEntitlements` en iOS, `queryPurchases` y el listener de Play Billing en Android). Es la vía de migración más corta.
- **Sin red:** acceso con la última respuesta en caché y, para compras locales verificadas (incluidos los pagos únicos), concesión temporal hasta poder confirmar.
- **Identidad:** ID anónimo `$anon_<uuid>` persistente en almacén seguro; `logIn(id)` cualquiera con las mismas reglas de validación que RevenueCat (sin los IDs prohibidos, sin `/`, hasta 100 caracteres).

## Qué se puede probar aquí

- Servidor y pruebas del núcleo en JVM (JUnit): sí.
- Android: requiere el SDK de Android y Gradle en esta máquina (no comprobado).
- Swift: compilación con xtool y el SDK de Darwin en WSL (comprobada su instalación en `ios-app-settings/XTOOL.md`); **una compra real o de sandbox no se puede probar sin un iPhone**.
- Las compras con StoreKit local de Xcode no las firma Apple y el servidor las rechaza: se prueba con sandbox.

## Orden

1. ~~Servidor: IDs anónimos y unión al iniciar sesión, política de traspaso por app, deshacer un enlace, `appAccountToken`, atributos.~~ **Hecho** (`/v1/identify`, `transfer_policy`, `PUT …/owner`, tokens de cuenta, atributos).
2. ~~Contrato y pruebas de conformidad.~~ **Hecho** (`contrato.md`, `conformidad.json`, `test/conformance.test.ts`).
3. Núcleo KMP más puente Android. **Hecho:** núcleo (`sdk/core`, clase `PurrchaseClient`, pruebas JVM contra el servidor real) y, en `androidMain`, la fachada `Purrchase` con la misma API que la de iOS (`configure`/`shared`, `products`, `purchase`, `logIn`, `customerInfo`, `syncPurchases`, `restorePurchases`; sincroniza al configurar y al volver a primer plano), `PlayBillingSource`, `PurchaseSync` y `SharedPreferencesStore`. La integración anterior se probó con compras reales de Google Play; la fachada, en un emulador contra el servidor (sin Play). Faltan una compra real con la fachada en un móvil y el cifrado con Keystore.
4. Puente Swift (StoreKit 2). **Hecho y probado en un iPhone (14/12/2026).** Paquete Swift (`sdk/ios`, producto `PurrchaseKit`; se publica en [purrchase-ios](https://github.com/danielhergil/purrchase-ios)): fachada `Purrchase` al estilo de RevenueCat (`configure`/`shared`, `purchase`, `logIn`, `customerInfo`, `syncPurchases`, `restorePurchases`; tipos propios, sin Kotlin a la vista), `StoreKitReader` (lee `Transaction.currentEntitlements` con `originalID` como clave) y el núcleo Kotlin como XCFramework binario `PurrchaseCore` (`iosArm64`, `iosSimulatorArm64`; `scripts/build-xcframework.sh`). Almacén `KeychainStore` (sobrevive a reinstalar; reserva en UserDefaults si el Keychain rechaza). La app SwiftUI de `sdk/ios-sample` compró, renovó y restauró una suscripción de sandbox real; resultado en [ios-mac/README.md](../ios-mac/README.md). Publicado desde la 0.1.0 ([publicar-ios](publicar-ios.md)). Pendiente: objetivo `iosX64` (simulador en Mac Intel).
5. Integración en la app del autor en modo observador.
