# iOS en el Mac: guía completa

Para quien abra una terminal con Claude Code en un Mac, sin más contexto que este repositorio. Léela entera antes de tocar nada. Se escribió el 14/12/2026 en una máquina Windows y **se ejecutó entera ese mismo día en un Mac**: el resultado, con las correcciones, está en la sección "Resultado" al final. Si algo no encaja, arréglalo y deja la corrección en esta guía.

## 1. Objetivo y cuándo has terminado

Comprobar de punta a punta, con una compra real de **sandbox de Apple en un iPhone**, que el SDK de iOS hace lo mismo que ya se comprobó en Android:

1. Compra: la app compra con StoreKit 2, el SDK la envía al servidor, el servidor la verifica con Apple y el cliente queda con el acceso `pro`.
2. Restauración en una instalación nueva: iniciar sesión recupera el acceso, y "Restaurar" no rompe nada.
3. Renovación: el servidor se entera de la renovación (aviso de Apple o reconciliación horaria).

**Has terminado** cuando:

- `GET /v1/check` (con la `sk_` de la app de pruebas) devuelve `ok: true` y `sdk.first_purchase` en `ok`;
- `GET /v1/customers/test-user-1` muestra `pro` activo con `store: "app_store"` y `environment: "Sandbox"`;
- el panel (entorno "Pruebas (sandbox)") muestra esa compra;
- has probado restaurar y has anotado el resultado en la sección 11.

## 2. El proyecto en diez líneas

- Alternativa open source a RevenueCat: un servidor (Hono + TypeScript, `src/`) recibe las compras de App Store y Google Play, decide el acceso de cada cliente y se lo dice a la app. Autoalojado (Docker, Node + SQLite) o en Cloudflare Workers + D1.
- Hay un panel web (`dashboard/`), un SDK propio (`sdk/`) y documentación para agentes (`docs/AGENTS.md`, `docs/llms.txt`, `docs/openapi.yaml`). Índice: `docs/README.md`.
- El SDK es **Kotlin Multiplatform**: un núcleo común (`sdk/core`, identidad, caché, cola de compras, sincronización) más un puente de tienda por plataforma. Android (Play Billing, Kotlin) ya está probado con compras reales. **iOS** (StoreKit 2) es un paquete Swift (`sdk/ios`, `PurrchaseKit`) que solo **lee** lo que el usuario posee; el núcleo Kotlin lo envía al servidor. Modo observador: la app sigue comprando y terminando transacciones ella misma.
- Contrato que cualquier SDK debe cumplir: `docs/sdk/contrato.md`. Arquitectura: `docs/sdk/arquitectura.md`.
- Estado de iOS (15/12/2026): hecho y publicado. Framework, proyecto de Xcode y compra real de sandbox en un iPhone, con renovación y restauración (ver "Resultado"). El paquete Swift se publica en su propio repositorio, [purrchase-ios](https://github.com/danielhergil/purrchase-ios) (Apache-2.0, versión `0.1.0`, en [Swift Package Index](https://swiftpackageindex.com/danielhergil/purrchase-ios)); ver [sdk/publicar-ios.md](../sdk/publicar-ios.md). Para volver a trabajar en iOS, la sección "Retomar en el Mac".
- Cloud de pruebas: un Worker de Cloudflare del autor, `https://subs-api-dev.<tu-cuenta>.workers.dev` (la URL exacta te la da el autor; no la pongas en archivos que se suban al repositorio). Tiene dos apps: una de una app real del autor (no la toques) y **"Subs Test"**, la de pruebas (`app_<id-de-la-app>`), ya configurada para este trabajo.
- Los ejemplos usan `org.example.substest`: el bundle id real de la app de pruebas te lo da el autor (va en `SUBS_BUNDLE_ID` al generar el proyecto con XcodeGen y en `apple_bundle_id` del servidor). La app de "Subs Test" ya está configurada en el servidor para Apple: `apple_bundle_id` = `org.example.substest` y el producto `app_store/pro_monthly` → acceso `pro`. **Faltan sus credenciales de Apple** (paso humano, sección 5).

## 3. Reglas de trabajo (obligatorias)

- **Responde y documenta en español.**
- **Secretos.** Nunca imprimas ni pegues en el chat, un commit o un log: la `sk_`, la clave .p8, `ADMIN_TOKEN`, `CREDENTIALS_KEY`. Léelos de archivos hacia variables de entorno (`K=$(cat archivo)`) y úsalos sin mostrarlos. La `pk_` es pública (va dentro de la app) pero tampoco la subas al repositorio: se inyecta al generar el proyecto.
- **No leas ni abras el archivo .p8**, ni lo escribas en formularios. Lo sube una persona al panel.
- **Contraseñas, códigos de verificación y el inicio de sesión del panel (`sk_`)**: los pone la persona. Tú no.
- **Gasto.** Si algo cuesta dinero (CI en macOS, Pub/Sub de Google, cuentas de pago), pregunta antes. Pub/Sub de Google está aparcado a propósito.
- **Despliegues y migraciones.** Pregunta antes de `wrangler deploy`, `wrangler secret put` y migraciones remotas de D1. Para esta tarea no hacen falta.
- **Git.** Haz commits locales pequeños en una rama propia sacada de `main` (por ejemplo `ios-mac`). **No hagas push sin que te lo pidan.** Termina los mensajes de commit con la línea de coautoría que te indique tu entorno. **No añadas nunca `docs/codex/`** (maquetas fuera del repositorio) ni los PNG sueltos de la raíz: haz `git add` con rutas explícitas, nunca `git add .` ni `git add docs`.
- **Nombres.** El nombre es **Purrchase** (antes "open-cats", descartado) y no se publica nada con él hasta que un abogado revise la marca. En la documentación no nombres la app real del autor (escribe "una app real del autor") ni su subdominio de workers.dev (`<tu-cuenta>`).
- **Estilo.** Código mínimo; los atajos deliberados llevan un comentario `ponytail:` con su límite.
- **Dispositivos y procesos.** Para un proceso, páralo solo si lo has lanzado tú.

## 4. Qué traer de la máquina Windows (no está en git)

Los secretos están en `data/`, que git ignora. La persona los pasa al Mac por un canal seguro (AirDrop, gestor de contraseñas, llave USB), **no por chat ni por correo**. Conviene guardarlos en una carpeta fuera del repositorio, por ejemplo `~/subs-secrets/`:

| Archivo (en Windows: `data/`) | Para qué | Sensible |
|---|---|---|
| `cloud-app2-pk.txt` | Clave pública de la app "Subs Test": va dentro de la app de pruebas | no secreta, pero no se commitea |
| `cloud-app2-sk.txt` | Clave secreta de esa app: solo para `GET /v1/check`, mirar clientes y entrar al panel | sí |
| El archivo `.p8` de Apple | Lo sube la persona al panel; el Mac no lo necesita | sí, **no lo leas** |

Además la persona te da: la URL del Worker y su **Team ID** de Apple Developer (para firmar la app).

## 5. Pasos que solo puede hacer una persona (Apple)

Sin esto no hay compra de sandbox. Pide a la persona que los haga y confirma uno a uno. Los nombres de los menús pueden haber cambiado.

1. **Identificador de la app** (developer.apple.com, Certificates, Identifiers & Profiles): registrar un App ID con el bundle id `org.example.substest`.
2. **App Store Connect, Apps, "+", New App**: plataforma iOS, bundle id `org.example.substest`, un SKU cualquiera. El nombre debe ser único en toda la App Store: si "Subs Test" está cogido, añade algo propio. No hace falta enviarla a revisión.
3. **Acuerdos**: Business, Agreements: el de "Paid Apps" activo (si la cuenta ya vende apps de pago o suscripciones, probablemente lo esté).
4. **Suscripción**: en la app, Monetization, Subscriptions: crear un grupo ("Pro") y una suscripción auto-renovable con **ID de producto `pro_monthly`**, duración 1 mes, un precio simbólico y su localización (nombre y descripción). Para que StoreKit la devuelva en sandbox debe estar en **"Ready to Submit"**: rellena todo lo que pida (puede exigir una captura para la revisión).
5. **Probador de sandbox**: App Store Connect, Users and Access, Sandbox, Testers: crear uno con un correo que no sea un Apple ID real. En el iPhone se inicia sesión en Ajustes, Desarrollador, **Apple Account de Sandbox** (iOS 16 o posterior); no hace falta cerrar la sesión normal.
6. **Credenciales del servidor para la app de pruebas.** La clave "In-App Purchase" (.p8) ya existe en la cuenta de Apple de la persona; tiene su Key ID y el Issuer ID (App Store Connect, Users and Access, Integrations, In-App Purchase). La persona entra al panel con la `sk_` de "Subs Test" (`https://subs-api-dev.<tu-cuenta>.workers.dev/panel/`), va a **Ajustes** y sube el .p8 con su Key ID e Issuer ID. Las credenciales son por app: la clave subida a otra app no vale aquí.
7. **Avisos de Apple (opcional pero recomendable)**: en App Store Connect, la app, App Information, App Store Server Notifications: poner **la misma URL en producción y en sandbox**, versión 2:
   `https://subs-api-dev.<tu-cuenta>.workers.dev/v1/apple/app_<id-de-la-app>/notifications`.
   `GET /v1/check` repite esa URL en `app_store.notifications`.
8. **iPhone**: modo desarrollador activado, conectado al Mac y de confianza. Xcode debe tener la cuenta de la persona (Settings, Accounts) para firmar.

Cuando la persona diga que están hechos 1 a 6, comprueba:

```sh
B=https://subs-api-dev.<tu-cuenta>.workers.dev     # la URL que te dio la persona
K2=$(cat ~/subs-secrets/cloud-app2-sk.txt)
curl -s -H "Authorization: Bearer $K2" $B/v1/check | python3 -c "import sys,json;[print(c['id'],c['status']) for c in json.load(sys.stdin)['checks']]"
```

`app_store.credentials` debe pasar a `ok` (el servidor no confirma que Apple los acepte hasta la primera reconciliación; `curl -s -X POST -H "Authorization: Bearer $K2" $B/v1/reconcile` y mira `app_store.error`).

## 6. Preparar el Mac

Comprueba y, si falta algo, dilo a la persona (instalar herramientas es lo habitual, pero avisa antes de instalar nada con coste):

```sh
xcodebuild -version        # Xcode estable reciente; abre Xcode una vez para aceptar la licencia
xcode-select -p
java -version              # JDK 17
git --version
brew --version             # para instalar xcodegen
```

- JDK 17: `brew install openjdk@17` y `export JAVA_HOME=$(/usr/libexec/java_home -v 17)`.
- XcodeGen: `brew install xcodegen`.
- Si Kotlin se queja de la versión de Xcode, mira la tabla de compatibilidad de Kotlin/Native y usa un Xcode soportado. El proyecto usa Kotlin 2.4.10 y Gradle 8.14.3 (wrapper).
- Mac Intel (sin Apple silicon): el simulador necesita además el objetivo `iosX64`. Para un iPhone real no hace falta.

Clona el repositorio y cambia de rama:

```sh
# el repositorio es privado: antes, `gh auth login` (o una clave SSH con acceso)
gh repo clone <usuario>/purrchase && cd purrchase
git checkout -b ios-mac
git log --oneline -5
```

## 7. Construir el núcleo Kotlin como framework

Desde `sdk/`:

```sh
cd sdk
./gradlew :purrchase-core:compileKotlinIosArm64 :purrchase-core:compileKotlinIosSimulatorArm64     # primero: comprobar que compila en el Mac
./gradlew :purrchase-core:linkReleaseFrameworkIosArm64 :purrchase-core:linkReleaseFrameworkIosSimulatorArm64
```

Eso genera `core/build/bin/iosArm64/releaseFramework/PurrchaseCore.framework` y la del simulador (`iosSimulatorArm64`). Junta las dos en un XCFramework:

```sh
xcodebuild -create-xcframework \
  -framework core/build/bin/iosArm64/releaseFramework/PurrchaseCore.framework \
  -framework core/build/bin/iosSimulatorArm64/releaseFramework/PurrchaseCore.framework \
  -output core/build/PurrchaseCore.xcframework
```

Lo que ya está preparado (compila en klib desde Windows, nunca enlazado):

- `sdk/core/build.gradle.kts` declara un framework estático `PurrchaseCore` por objetivo iOS. No usa el envoltorio `XCFramework` de Gradle porque su clase no se resolvió desde Windows; si en el Mac funciona, puedes cambiarlo y borrar el paso de `xcodebuild`.
- `sdk/core/src/iosMain/kotlin/purrchase/sdk/Ios.kt`: `purrchaseConfigure(publicKey, baseUrl)` y `purrchaseSync(subs)` (hoy los usa la fachada `Purrchase`). Existen porque Swift no ve los argumentos por defecto de Kotlin. En Swift salen como `IosKt.purrchaseConfigure(...)`.

Si falla el enlazado, lee el error entero: lo más probable es la versión de Xcode, una configuración de Kotlin/Native o los avisos de Ktor Darwin. Anota qué ajustaste.

## 8. Crear y ejecutar la app de pruebas

La app está escrita como fuente: `sdk/ios-sample/Sources/SubsTestApp.swift` (SwiftUI, seis botones como la de Android) y `sdk/ios-sample/project.yml` (XcodeGen). Nada de esto se ha compilado nunca.

```sh
cd sdk/ios-sample
export SUBS_URL=https://subs-api-dev.<tu-cuenta>.workers.dev
export SUBS_PK=$(cat ~/subs-secrets/cloud-app2-pk.txt)
export DEVELOPMENT_TEAM=<Team ID de la persona>
export SUBS_BUNDLE_ID=<bundle id de la app de pruebas>
xcodegen
open SubsTest.xcodeproj
```

El proyecto generado (`*.xcodeproj`) está en `.gitignore`: la URL y la clave se inyectan como variables de entorno del esquema de Xcode y no se commitean. Por eso la app solo funciona lanzada desde Xcode; si la abres desde la pantalla de inicio, el botón 1 dirá que faltan.

En Xcode: elige tu iPhone como destino, deja la firma automática con el equipo de la persona y ejecuta. En el iPhone debe estar iniciada la cuenta de sandbox (sección 5, punto 5).

Qué hace cada botón (mismo flujo que Android):

1. **Start**: configura el SDK (`pk_` y URL), crea el id anónimo, pide el token de cuenta y lee el cliente. Debe salir `pro=false`.
2. **Log in as test user**: se identifica como `test-user-1` y fusiona el anónimo.
3. **Buy**: lee el producto `pro_monthly` con StoreKit 2, compra pasando el token de cuenta como `appAccountToken`, envía el JWS al servidor (`reportPurchase`) y **solo entonces** hace `transaction.finish()`.
4. **Sync**: sincronización automática (`sync(owned:)`): nunca quita una compra a otro cliente.
5. **Restore**: restauración explícita (`restore(owned:)`): aplica la política de traspaso.
6. **Customer**: lectura forzada del cliente.

Puntos donde lo más probable es que haya que corregir código, porque nunca se compiló:

- Nombres que genera Kotlin/Native: `IosKt`, `ReceiptApple`, `Owned`, `PurchaseSync`, `Purrchase`. Abre `core/build/PurrchaseCore.xcframework/*/PurrchaseCore.framework/Headers/PurrchaseCore.h` y usa los nombres reales.
- Las funciones `suspend` de Kotlin llegan a Swift como `async throws`. Si no, tienen una versión con `completionHandler`.
- El `enum` de lectura de StoreKit es `StoreKitReader` y el módulo del paquete, `PurrchaseKit` (la fachada Swift se llama `Purrchase`, así que el módulo no puede llamarse igual; el cliente de Kotlin que envuelve es `PurrchaseClient`).
- Los enteros y booleanos de Kotlin pueden salir como `KotlinInt`, `KotlinBoolean`.
- **No quites los `@Throws(Exception::class)`** de las funciones `suspend` públicas de `Purrchase` y `PurchaseSync`: sin ellos, cualquier excepción de Kotlin (un 409, un fallo de red) cierra la app de iOS en vez de llegar al `catch` de Swift (solo `CancellationException` cruza sin la anotación).

## 9. Probar y comprobar en el servidor

Con el iPhone en sandbox, en este orden: **1, 2, 3** (confirma la compra en el cuadro de Apple; es de sandbox, no cobra) y **6**. Luego, desde el Mac:

```sh
B=https://subs-api-dev.<tu-cuenta>.workers.dev
K2=$(cat ~/subs-secrets/cloud-app2-sk.txt)
curl -s -H "Authorization: Bearer $K2" $B/v1/check | python3 -c "import sys,json;[print(c['id'],c['status']) for c in json.load(sys.stdin)['checks']]"
curl -s -H "Authorization: Bearer $K2" $B/v1/customers/test-user-1
curl -s -H "Authorization: Bearer $K2" $B/v1/customers/test-user-1/history
```

Debes ver `sdk.first_purchase` en `ok`, el acceso `pro` activo (`store: app_store`, `environment: Sandbox`) y en el historial un `INITIAL_PURCHASE`. Su `source` puede ser `push` en vez de `sdk`: el aviso de Apple suele llegar antes que el SDK.

Lo que ya se sabe del sandbox:

- **Las suscripciones mensuales de sandbox se renuevan cada 5 minutos**, unas 6 veces y luego terminan. Cuenta con unos 30 minutos de prueba.
- **El panel empieza en "Producción"** y las compras de sandbox solo salen con el selector en "Pruebas (sandbox)"; el panel ya avisa cuando solo hay datos de prueba.
- **Sin aviso en tiempo real, el servidor se entera hasta una hora tarde** (reconciliación horaria). Forzarla: `curl -s -X POST -H "Authorization: Bearer $K2" $B/v1/reconcile`. Con los avisos de Apple configurados (paso 7) debería ser inmediato; verifica que llega un evento en `GET /v1/events`.
- **Las compras con un archivo StoreKit de Xcode no sirven**: no las firma Apple y el servidor las rechaza con 400. Solo sandbox real, en un iPhone.

Pruebas siguientes:

1. **Restauración.** Desinstala la app, vuelve a instalarla desde Xcode, botón **1**, **5** (Restore) y **6**. No pulses Buy. Desde que el SDK guarda en el Keychain (ver "Paquete Swift, fachada y Keychain"), el botón 1 ya sale como `test-user-1`: el Keychain conserva la sesión tras reinstalar. Para probar la restauración desde un anónimo, borra antes el Keychain (en el simulador, `xcrun simctl keychain <id> reset`) o usa otro dispositivo; entonces 1 da un anónimo y 2 da `created=false` con el acceso.
2. **Renovación.** Mira el historial a los 5 minutos: debe aparecer `RENEWAL` (por aviso o por reconciliación).
3. **Aislamiento.** Esa compra debe aparecer solo en "Subs Test", no en la otra app de la nube.

## 10. Si algo falla

| Síntoma | Causa probable |
|---|---|
| Buy dice "producto no encontrado" | El producto no está en "Ready to Submit", el id no es exactamente `pro_monthly`, el bundle id no coincide o falta la cuenta de sandbox en el iPhone. A veces tarda un rato tras crearlo. |
| `POST /v1/purchases` devuelve `bundle_mismatch` | `apple_bundle_id` de la app del servidor no es el bundle id real de la app (`GET /v1/app`). |
| Rechazo de la firma o error 400 | Compra hecha con un archivo StoreKit local en vez de sandbox real. |
| `app_store.credentials` no pasa a `ok` | El .p8 no se subió a **esta** app, o el Key ID o Issuer ID están mal. Mira `last_error` en el panel (Ajustes) tras `POST /v1/reconcile`. |
| El cliente queda sin acceso tras comprar | La compra quedó en la cola del SDK por un fallo de red; `flushQueue()` o abrir la app de nuevo la reintenta. Lee el `hint` del error del servidor. |
| Todo bien pero el panel sale vacío | Selector en "Producción": cámbialo a "Pruebas (sandbox)". |

Todos los errores del servidor traen `{error, hint}`: lee el `hint`. `GET /v1/check` dice qué falta y cómo arreglarlo.

## 11. Cuando termines

1. **Anota aquí el resultado** (qué funcionó, qué hubo que corregir, versiones de Xcode y Kotlin usadas): una sección "Resultado" al final de este archivo.
2. Si corregiste el código Swift o Kotlin, deja los cambios en `sdk/ios`, `sdk/ios-sample` y `sdk/core`; actualiza `docs/recetas/conectar-ios.md` y el estado del punto 4 de `docs/sdk/arquitectura.md`.
3. Haz commits locales con rutas explícitas. Cuando la persona lo pida, haz push de tu rama (`ios-mac`) y la persona la integra en `main`.
4. Pendientes que no son de esta tarea: publicar el paquete Swift ([sdk/publicar-ios.md](../sdk/publicar-ios.md)) y CI en macOS (puede costar dinero: pregunta).

## Apéndice: lo que expone el núcleo a Swift

Las apps no lo usan: lo envuelve la fachada `Purrchase` de `PurrchaseKit` (ver "Paquete Swift, fachada y Keychain"), que nombra estos tipos como `PurrchaseCore.PurrchaseClient`, `PurrchaseCore.CustomerInfo`… Esto es lo que ve la fachada.

- `purrchaseConfigure(publicKey:baseUrl:) -> PurrchaseClient` (lanza con una clave inválida); `purrchaseSync(subs:) -> PurchaseSync`.
- `PurrchaseClient`: `appUserId()`, `accountToken()`, `logIn(id:)` (devuelve `LogInResult` con `created`), `logOut()`, `customerInfo(forceRefresh:)`, `reportPurchase(receipt:background:)`, `flushQueue()`, `setAttributes(_:)`.
- `CustomerInfo`: `entitlements` (diccionario nombre a `Entitlement`), `subscriptions`, `isActive(entitlement:)`.
- `PurchaseSync`: `sync(owned:)` (automática) y `restore(owned:)` (explícita); `Owned(key:receipt:)`; `ReceiptApple(signedTransaction:)`.
- Errores: `PurrchaseException` con `code` (`ConfigurationError`, `InvalidInput`, `InvalidCredentials`, `ReceiptAlreadyInUse`, `StoreUnavailable`, `NetworkError`, `Unknown`), `hint` y `retryable`.
- Swift (`PurrchaseKit`, interno): `StoreKitReader.ownedTransactions()`.
- Comportamiento exacto: `docs/sdk/contrato.md`.

## Resultado (en curso, 14/12/2026)

Mac con Apple silicon, Xcode 26.1 (17B55), Kotlin 2.4.10, Gradle 8.14.3, JDK 17 de Homebrew (`openjdk@17`; Homebrew no lo registra en `/usr/libexec/java_home`, así que se usa `export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home`).

- Sección 7: el núcleo compila y enlaza para `iosArm64` e `iosSimulatorArm64` sin cambios; `xcodebuild -create-xcframework` funciona.
- Sección 8: `SubsTestApp.swift` y `SubsStoreKit` (nombre de entonces; después se renombró a `PurrchaseKit` y se añadió `PurrchaseClient`, sin verificar: ver "Verificar el paquete Swift") compilan sin cambios; los nombres de Kotlin (`IosKt`, `ReceiptApple`, `Owned`…) coinciden con la cabecera generada.
- Corrección: el simulador genérico también enlaza `x86_64` y el framework no tiene ese objetivo; `project.yml` excluye `x86_64` en el simulador (`EXCLUDED_ARCHS`).
- Comprobado: `xcodebuild` (sin firma) da `BUILD SUCCEEDED` para simulador y para iPhone. Falta la compra real de sandbox (pasos humanos de la sección 5).
- Sección 5, hecha desde Chrome por el agente con la sesión de la persona: App ID explícito (In-App Purchase viene activado), app en App Store Connect (el nombre "Subs Test" ya estaba cogido: se usó otro; "Acceso limitado" salía desactivado y se dejó "ilimitado"), grupo "Pro" con su nombre en pantalla, suscripción `pro_monthly` de 1 mes con precio, disponibilidad, nombre comercial y captura de revisión (sacada del simulador con `xcrun simctl io <id> screenshot`), y la URL de avisos en producción y sandbox. Con eso la suscripción queda "En preparación para el envío" (Ready to Submit en español). Ojo en los formularios de App Store Connect: pulsar Intro en un desplegable envía el formulario entero.
- Al compilar con `-allowProvisioningUpdates` antes de registrar el App ID, Xcode firma con el perfil comodín (`*`), que no vale para compras: registra antes el App ID.
- **Primera compra real de sandbox (14/12/2026, iPhone 8 con iOS 16.7):** botones 1, 2, 3 y 6 → `logIn created=true`, `pro=false`, `buy ok: pro=true`, `pro=true`. En el servidor, `test-user-1` con `pro` activo (`store: app_store`, `environment: Sandbox`). El aviso de Apple llegó 1 s después de la compra (`app_store.notifications` en `ok`) y la renovación a los 4 minutos, también por aviso (`RENEWAL`).
- La app se lanza desde Xcode sin tocar la interfaz: AppleScript (`tell application "Xcode"`, `set active run destination of workspace document … to (first run destination … whose name is "iPhone")`, `run`). `devicectl` no ve iPhones con iOS 16.
- **`sdk.first_purchase` sigue en "recommended" aunque el SDK funcionó:** el aviso de Apple llega antes que el `POST /v1/purchases` del SDK, que encuentra la compra ya enlazada a ese cliente ("already_linked") y no escribe ningún evento. El check solo cuenta eventos con `source = 'sdk'`, así que depende de quién llegue primero. Arreglado el 14/12/2026: el primer informe del SDK queda en `apps.sdk_purchase_at` (migración 0012), aplicado y desplegado; tras pulsar Sync en el iPhone, `sdk.first_purchase` pasó a `ok`.
- **Reconciliación:** la API de Apple responde 401 en producción para esta app (nunca publicada) y acepta la clave en sandbox (`refreshed: 1`). Arreglado que un fallo de producción no corte sandbox, y desplegado el 14/12/2026: tras desplegar, la reconciliación lee el historial de sandbox (`already_had: 2`). El check `reconcile` sigue en "recommended" mientras producción responda 401, porque guarda ese error; es lo esperado en una app de pruebas que nunca se publica.
- **Restauración (14/12/2026):** app borrada y reinstalada desde Xcode; botones 1, 2, 5 y 6 → `pro=false` (anónimo), `logIn created=false` con `pro=true`, `restore ok`, `pro=true`. En el servidor sigue una sola compra (la misma `original_tx_id`), sin duplicados ni traspasos, y las renovaciones de sandbox siguen llegando por aviso cada 5 minutos.

## Retomar en el Mac

Lo que hace falta para volver a construir y ejecutar la app de pruebas (todo comprobado el 14/12/2026):

```sh
# requisitos: Xcode, XcodeGen (brew install xcodegen), JDK 17 (brew install openjdk@17), Node 22 (nvm)
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
scripts/build-xcframework.sh      # núcleo Kotlin en sdk/core/build: lo usa sdk/ios/Package.swift
cd sdk/ios-sample
export SUBS_URL=https://subs-api-dev.<tu-cuenta>.workers.dev SUBS_PK=$(cat ../../data/cloud-app2-pk.txt) DEVELOPMENT_TEAM=<Team ID> SUBS_BUNDLE_ID=<bundle id>
xcodegen && open SubsTest.xcodeproj
```

- Las claves de la app de pruebas van en `data/` (ignorado por git); el Team ID está en developer.apple.com, Membership.
- Ejecutar en el iPhone sin tocar Xcode: `osascript -e 'tell application "Xcode" to tell workspace document "SubsTest.xcodeproj" to run'` (antes, elegir el iPhone como destino; ver la nota de AppleScript en "Resultado").
- Ya existen en Apple: App ID `org.example.substest`, la app en App Store Connect, la suscripción `pro_monthly` (grupo "Pro", 1 mes) y la URL de avisos. Hay probadores de sandbox creados (Users and Access, Sandbox).
- **Publicar una versión nueva del SDK** (solo en un Mac, hasta que lo haga la CI de macOS): clon de `purrchase-ios` junto a este repositorio (`git clone https://github.com/danielhergil/purrchase-ios.git ../purrchase-ios`) y `scripts/release-ios.sh <versión> ../purrchase-ios`; el resto de pasos, en [sdk/publicar-ios.md](../sdk/publicar-ios.md). No edites `purrchase-ios` a mano: se regenera entero en cada versión.
- La app de pruebas del servidor (`app_<id-de-la-app>`) tiene subido el .p8; `test-user-1` ya tiene una compra de sandbox (caduca sola tras unas 6 renovaciones). Para probar otra primera compra, usa otro probador o borra su historial en App Store Connect.

## Paquete Swift, fachada y Keychain (14/12/2026, comprobado)

`scripts/build-xcframework.sh`, `Package.swift` en la raíz y la app de pruebas funcionan en el Mac (Xcode 26.1). Cambios respecto a lo escrito en Windows:

- **Fachada.** `PurrchaseClient` se sustituyó por `Purrchase` (`sdk/ios/Sources/PurrchaseKit/Purrchase.swift`), al estilo de RevenueCat: `try Purrchase.configure(apiKey:serverURL:finishTransactions:)`, `Purrchase.shared`, `logIn`, `logOut`, `customerInfo`, `purchase`, `syncPurchases`, `restorePurchases`, `appAccountToken`, `setAttributes`. Usa tipos propios y no reexporta `PurrchaseCore`. Es `@MainActor` (el núcleo exige el hilo principal) y sincroniza sola al configurar, al volver a primer plano y con `Transaction.updates`. Uso: [recetas/conectar-ios.md](../recetas/conectar-ios.md).
- **Publicación.** `Package.swift` usa `sdk/core/build/PurrchaseCore.xcframework` si existe y, si no, `coreURL` y `coreChecksum`, que escribe `scripts/build-xcframework.sh --release`. Manifiesto de privacidad en `PurrchaseKit`. Guía: [sdk/publicar-ios.md](../sdk/publicar-ios.md).
- **Keychain.** El almacén en iOS es `KeychainStore` (`sdk/core/src/iosMain/kotlin/purrchase/sdk/KeychainStore.kt`): una contraseña genérica por clave, servicio `subs_sdk`, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`. El id anónimo, la sesión, la caché y la cola sobreviven a reiniciar y a reinstalar. Si el Keychain rechaza una escritura, el valor va a UserDefaults con las claves de antes (`subs_sdk.*`), y lo que haya allí pasa al Keychain en la primera lectura. `./gradlew :purrchase-core:iosSimulatorArm64Test` solo prueba esa reserva: Kotlin/Native lanza el binario de pruebas sin app y el Keychain responde `errSecNotAvailable` (-25291).

Comprobado:

- **Simulador (iPhone 17 Pro, iOS 26.1).** Sin firma (`CODE_SIGNING_ALLOWED=NO`) el Keychain rechaza las escrituras: el mismo `appUserId` tras reiniciar sale de UserDefaults. Instalando encima la versión firmada (en el simulador basta `CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=`), el mismo id pasa al Keychain; desinstalando y volviendo a instalar, sigue el mismo. Con la fachada, contra el servidor de pruebas: identidad, inicio de sesión, sync, restore, cliente con su fecha de caducidad, un error de id inválido como `PurrchaseError.invalidInput` con su `hint`, y cierre de sesión.
- **iPhone 8 (iOS 16.7), sandbox.** La versión nueva, instalada encima, arrancó ya como `test-user-1` (UserDefaults pasó al Keychain). La primera vez, Buy no mostró el cuadro de Apple y dio `pro=false`: la versión anterior no terminaba las renovaciones que llegan por `Transaction.updates`, y mientras haya una transacción sin terminar de un producto, `product.purchase()` la devuelve en vez de comprar. Arreglado en `purchase(_:)`: antes de comprar envía y termina las transacciones pendientes de ese producto, y lanza un error si StoreKit devuelve una transacción anterior a la compra que ya no da acceso (si sigue vigente, por ejemplo porque ya estabas suscrito, la da por buena). La app de pruebas se configura con `finishTransactions: true`. Tras el arreglo salió el cuadro, `buy ok: pro=true`, y el aviso de Apple llegó en menos de un segundo (volver a suscribirse en el mismo grupo mantiene `original_tx_id`: queda como `RENEWAL` + `UNCANCELLATION`).
- **iPhone, con la rama reconstruida sobre `main` (nombres `Purrchase`, paquete en la raíz).** Botón 1 como `test-user-1` (el Keychain conservó la sesión), y tras caducar la suscripción de sandbox, Buy compró de nuevo: transacción nueva, `pro=true` y aviso de Apple en un segundo. Para que Xcode resolviera el paquete de la raíz tras regenerar el proyecto hubo que cerrar Xcode y volver a abrirlo (`Missing package product 'PurrchaseKit'`); `xcodebuild` lo resolvía bien.
- `scripts/build-xcframework.sh --release 0.1.0 <repo de ejemplo>`: `Package.swift` con URL y checksum, manifiesto válido.

Herramientas de la app de pruebas:

- Buy escribe en el registro, con `[antes]` y `[después]`, la última transacción y el estado de la suscripción según StoreKit.
- Sin tocar la interfaz, en el simulador: `SUBS_AUTOSTART=1` pulsa el botón 1 al arrancar; `SUBS_AUTOSTART=all` recorre 1, 2, 4, 5 y 6, un `logIn("null")` que debe fallar con `invalidInput` y un `logOut`. El registro sale por consola:

```sh
# con las variables de "Retomar en el Mac" exportadas y la app instalada en el simulador $D
export SIMCTL_CHILD_SUBS_URL=$SUBS_URL SIMCTL_CHILD_SUBS_PK=$SUBS_PK SIMCTL_CHILD_SUBS_AUTOSTART=all
xcrun simctl launch --console-pty --terminate-running-process $D $SUBS_BUNDLE_ID   # hasta "done"; Ctrl+C
```

Publicada la versión `0.1.0` el 15/12/2026 y comprobada desde un proyecto nuevo por URL. Ese mismo día el paquete pasó a su propio repositorio, [purrchase-ios](https://github.com/danielhergil/purrchase-ios): la raíz de este ya no es un paquete Swift, el manifiesto de desarrollo es `sdk/ios/Package.swift` y la app de pruebas lo usa por ruta (`path: ../ios`). Ver [sdk/publicar-ios.md](../sdk/publicar-ios.md).
