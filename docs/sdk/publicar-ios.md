# Publicar el SDK de iOS (paquete Swift)

El paquete es **este repositorio**: `Package.swift` está en la raíz y ofrece el producto `PurrchaseKit`. El núcleo Kotlin (`PurrchaseCore`) es un objetivo binario: un XCFramework que SwiftPM descarga de una release de GitHub y comprueba con su checksum, como hacen los SDK que se distribuyen compilados. La app lo añade en Xcode (File, Add Package Dependencies) o en su `Package.swift`:

```swift
.package(url: "https://github.com/danielhergil/purrchase", from: "0.1.0")   // producto "PurrchaseKit"
```

Uso: [recetas/conectar-ios.md](../recetas/conectar-ios.md).

## Qué hay

- `Package.swift` (raíz): producto `PurrchaseKit`, iOS 15 o posterior (StoreKit 2). Dos objetivos:
  - `PurrchaseKit` (`sdk/ios/Sources/PurrchaseKit`): la fachada en Swift `Purrchase`, al estilo de RevenueCat, y `StoreKitReader` (interno). Tiene tipos propios (`CustomerInfo`, `EntitlementInfo`, `SubscriptionInfo`, `PurrchaseError`, `PurchaseResult`) y no reexporta el núcleo: la app no ve nada de Kotlin. Es `@MainActor` porque el núcleo Kotlin exige el hilo principal en sus funciones `suspend`.
  - `PurrchaseCore`: el núcleo Kotlin, objetivo binario. Si existe `sdk/core/build/PurrchaseCore.xcframework` (lo deja `scripts/build-xcframework.sh`), se usa ese; si no, `coreURL` y `coreChecksum`.
- `sdk/ios/Sources/PurrchaseKit/PrivacyInfo.xcprivacy`: manifiesto de privacidad de todo el SDK (UserDefaults con motivo CA92.1; id de usuario e historial de compras, enlazados, sin rastreo, para el funcionamiento de la app).
- `scripts/build-xcframework.sh`: construye el núcleo; con `--release` escribe además la URL y el checksum en `Package.swift`. No publica nada.

## Desarrollo

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
scripts/build-xcframework.sh          # tras cada cambio en sdk/core; Package.swift usa la compilación local
```

La app de pruebas (`sdk/ios-sample`, ver [ios-mac/README.md](../ios-mac/README.md)) añade el paquete por ruta local, como lo haría un tercero.

## Publicar una versión

SwiftPM descarga el binario sin credenciales, así que el repositorio tiene que ser público (lo es desde el 15/12/2026).

**Versiones publicadas:** `0.1.0` (15/12/2026, checksum `1646d469…`). Comprobada desde un proyecto nuevo y vacío que añade el paquete por URL, con la carpeta de paquetes vacía: SwiftPM resolvió la etiqueta `0.1.0`, descargó el núcleo de la release y compiló para simulador y para iPhone. Su zip lleva además entradas `__MACOSX` (sin efecto); desde entonces el script ya no las genera.

1. En una rama sacada de `main`: `scripts/build-xcframework.sh --release <versión> https://github.com/danielhergil/purrchase` (versión `X.Y.Z`, sin `v`: SwiftPM resuelve las etiquetas semver). Escribe `coreURL` (el asset de la release `<versión>`) y `coreChecksum` en `Package.swift`, deja el zip en `sdk/core/build/PurrchaseCore.xcframework.zip` y borra la compilación local para que el manifiesto se resuelva como en una app.
2. Commit de `Package.swift`, PR y fusión en `main` (la etiqueta tiene que apuntar a un commit cuyo `Package.swift` lleve esa URL y ese checksum). Guarda una copia del zip: si vuelves a ejecutar el script, cambia el checksum.
3. Crear la release (y con ella la etiqueta) sobre ese `main`, con el zip como asset: `gh release create <versión> <copia del zip> --target <commit de main>`. El nombre de la etiqueta y el del archivo deben coincidir con la URL.
4. Comprobar desde fuera: un proyecto nuevo añade el paquete por URL y compila para simulador y para iPhone. Si el checksum no coincide, SwiftPM lo dice al resolver.

No se puede volver a subir un zip distinto para la misma versión: el checksum publicado dejaría de coincidir. Se publica otra versión.

## Pendiente

- Un repositorio aparte solo para el paquete (como `purchases-ios` de RevenueCat), si pesa que SwiftPM clone también el servidor.
- Revisión de la marca antes de publicar con el nombre (hoja de ruta, fase 0).
- Avisar a la app de los cambios de `CustomerInfo` (como `customerInfoStream` de RevenueCat) y de los fallos de la sincronización automática (hoy se reintenta en silencio).
