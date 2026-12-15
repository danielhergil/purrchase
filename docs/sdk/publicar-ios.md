# Publicar el SDK de iOS (paquete Swift)

El paquete se publica en su propio repositorio, **[purrchase-ios](https://github.com/danielhergil/purrchase-ios)**, con licencia Apache-2.0 en la raíz, como `purchases-ios` de RevenueCat. La app lo añade en Xcode (File, Add Package Dependencies) o en su `Package.swift`:

```swift
.package(url: "https://github.com/danielhergil/purrchase-ios", from: "0.1.0")   // producto "PurrchaseKit", iOS 15 o posterior
```

Uso: [recetas/conectar-ios.md](../recetas/conectar-ios.md).

**Por qué un repositorio aparte.** SwiftPM y [Swift Package Index](https://swiftpackageindex.com/danielhergil/purrchase-ios) toman la licencia del `LICENSE` de la raíz, que aquí es la del servidor (AGPL-3.0), y SwiftPM clonaba el monorepo entero. `purrchase-ios` es **un espejo**: se genera desde `sdk/ios` en cada versión y no se edita a mano. El código, las pruebas, las incidencias y los PR siguen en este repositorio.

## Qué hay

- `sdk/ios/Sources/PurrchaseKit`: la fachada en Swift `Purrchase`, al estilo de RevenueCat, y `StoreKitReader` (interno). Tiene tipos propios (`CustomerInfo`, `EntitlementInfo`, `SubscriptionInfo`, `PurrchaseError`, `PurchaseResult`) y no reexporta el núcleo: la app no ve nada de Kotlin. Es `@MainActor` porque el núcleo Kotlin exige el hilo principal en sus funciones `suspend`.
- `sdk/ios/Sources/PurrchaseKit/PrivacyInfo.xcprivacy`: manifiesto de privacidad de todo el SDK (UserDefaults con motivo CA92.1; id de usuario e historial de compras, enlazados, sin rastreo, para el funcionamiento de la app).
- `sdk/ios/Package.swift`: manifiesto **de desarrollo**. El núcleo Kotlin (`PurrchaseCore`) es la compilación local, `sdk/core/build/PurrchaseCore.xcframework`. Lo usa la app de pruebas.
- `sdk/ios/mirror/`: el README y el `.gitignore` del espejo.
- `scripts/build-xcframework.sh`: construye el núcleo (XCFramework, zip y checksum).
- `scripts/release-ios.sh <versión> <clon de purrchase-ios>`: construye el núcleo y escribe en el espejo `Package.swift` (con el núcleo como objetivo binario: URL del asset de esa release y su checksum), `Sources/PurrchaseKit`, `LICENSE` (copia de `sdk/LICENSE`), `README.md`, `.gitignore` y el zip en `.release/` (ignorado por git). No publica nada.

## Desarrollo

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
scripts/build-xcframework.sh          # tras cada cambio en sdk/core; sdk/ios/Package.swift usa la compilación local
```

La app de pruebas (`sdk/ios-sample`, ver [ios-mac/README.md](../ios-mac/README.md)) añade `sdk/ios` por ruta local.

## Publicar una versión

1. Los cambios del SDK, fusionados en `main` de este repositorio.
2. Desde `main` limpio: `scripts/release-ios.sh <versión> <clon de purrchase-ios>` (versión `X.Y.Z`, sin `v`: SwiftPM resuelve las etiquetas semver). El script avisa si `sdk/` tiene cambios sin commit.
3. En el clon: `git add -A`, commit con el mensaje que sugiere el script (lleva el commit de origen) y push a `main`.
4. Release (y con ella la etiqueta) con el zip de ese mismo paso: `gh release create <versión> .release/PurrchaseCore.xcframework.zip -R danielhergil/purrchase-ios --target main`. El nombre de la etiqueta y el del archivo deben coincidir con la URL de `Package.swift`. No vuelvas a ejecutar el script entre el commit y la release: cada compilación cambia el checksum.
5. Comprobar desde fuera: un proyecto nuevo añade el paquete por URL, con la carpeta de paquetes vacía (`-clonedSourcePackagesDirPath` a una carpeta nueva), y compila para simulador y para iPhone. Si el checksum no coincide, SwiftPM lo dice al resolver.

No se puede volver a subir un zip distinto para la misma versión: el checksum publicado dejaría de coincidir. Se publica otra versión.

## Versiones publicadas

- **purrchase-ios `0.1.0`** (15/12/2026, checksum `20673802…`, desde `a61e59b`). Comprobada: un proyecto vacío la añadió por URL; SwiftPM resolvió la etiqueta, descargó el núcleo de la release (sin entradas `__MACOSX`) y compiló para simulador y para iPhone, con el manifiesto de privacidad. Descarga 160 KB en lugar del monorepo.
- *Antigua:* `0.1.0` de este repositorio (`Package.swift` en la raíz, misma fachada). Su etiqueta y su release se quedan para no romper a nadie que la use, pero no habrá más versiones aquí: la raíz ya no es un paquete Swift.

## Swift Package Index

El paquete está en el índice: <https://swiftpackageindex.com/danielhergil/purrchase-ios> (alta el 15/12/2026). No aloja nada: es el buscador de paquetes Swift; compila cada versión y publica con qué es compatible. Resultado de la `0.1.0`: Swift 6.1, 6.2, 6.3 y 6.4; plataforma iOS (lo esperado: el SDK es solo para iOS). Licencia mostrada: Apache 2.0. Las etiquetas de compatibilidad del `README.md` (y del README del espejo) salen de su API y se actualizan solas.

- **Versiones nuevas:** no hay que hacer nada; el índice detecta las etiquetas semver nuevas de `purrchase-ios` y las compila.
- **Altas y retiradas:** con los formularios de incidencias de [SwiftPackageIndex/PackageList](https://github.com/SwiftPackageIndex/PackageList/issues/new/choose), desde el navegador y con la cuenta personal del autor (`danielhergil`). Por API (`gh issue create`) no sirve: la incidencia sale sin la etiqueta "Add Package" o "Remove Package" y su automatización la ignora. Su bot valida la petición y abre un PR, y un mantenedor lo aprueba (el 15/12/2026 tardaron entre minutos y unas 6 horas).
- **Cuidado en las retiradas:** su bot toma como paquete cualquier URL de GitHub del formulario, también la de las notas. Una retirada con "Moved to https://github.com/…/purrchase-ios" en las notas intentó retirar el paquete nuevo y falló. En las notas, nada de URLs; y hay que marcar la casilla de autor.
- **Historia:** el 15/12/2026 se dio de alta primero el monorepo (`danielhergil/purrchase`, PR #16763 de su lista), que mostraba la licencia AGPL-3.0 del servidor; al separar el paquete se retiró (#16775) y se dio de alta `purrchase-ios`. Como el PR de alta se creó antes de fusionar la retirada, su validación volvía a probar el monorepo (ya sin `Package.swift`) y fallaba; un mantenedor lo regeneró (#16782). Si hay que hacer las dos cosas, mejor retirar primero y dar de alta después.

## Pendiente

- Revisión de la marca antes de publicar con el nombre (hoja de ruta, fase 0).
- Avisar a la app de los cambios de `CustomerInfo` (como `customerInfoStream` de RevenueCat) y de los fallos de la sincronización automática (hoy se reintenta en silencio).
- Publicar desde la CI de macOS (con el repositorio público los minutos son gratis) en lugar de desde un Mac a mano. Mientras tanto, cada versión nueva necesita un Mac con Xcode y JDK 17.
