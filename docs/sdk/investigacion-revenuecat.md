# Investigación: el SDK de RevenueCat y cómo lo superamos

Fecha: 11/12/2026. Fuente: documentación pública de RevenueCat (identificación de clientes, comportamiento al restaurar, CustomerInfo, errores, compras, atributos, configuración, finalizar transacciones, ofertas, paywalls, webhooks y compras no recurrentes). Es una lectura de la documentación, no del código del SDK. Lo que la documentación no dice se marca como **no verificado**.

Páginas que **no** se leyeron y que conviene revisar antes de cerrar el diseño: *trusted entitlements* (verificación de respuestas), *Google Play renewal extensions*, targeting/placements/experimentos, y cómo se comporta la caché de ofertas sin red.

## 1. Identidad

**Cómo funciona en RevenueCat**

- `configure(apiKey, appUserID?)`. Sin ID, el SDK genera uno anónimo con prefijo `$RCAnonymousID:` y lo guarda en el dispositivo. Reinstalar la app o llamar a `logOut()` crea otro.
- `logIn(id)` devuelve `(customerInfo, created)`. Si el ID no existe, se crea. Cambiar de cuenta no exige `logOut()` antes.
- Los IDs distinguen mayúsculas y valen para todo el proyecto: el mismo ID en iOS y Android es el mismo cliente.
- IDs prohibidos: `null`, `none`, `nil`, `undefined`, `unknown`, `anonymous`, `guest`, `-1`, `0`, `[]`, `{}`, `[object Object]`, cadena vacía, `\x00`, `no_user`, `unidentified`, `(null)`, `NaN`, y cualquier ID con `/`. Recomendado: menos de 100 caracteres, no adivinables (UUID v4), nunca email ni IDFA, nunca una cadena fija.

**Qué pasa al iniciar sesión (anónimo → cuenta)**

| ID actual | ID que se da | Resultado |
|---|---|---|
| Anónimo | No existe, o existe sin alias anónimo | Se fusionan: el cliente conserva las compras |
| Anónimo | Existe y ya tiene un alias anónimo | Sin fusión ni traspaso de compras |
| Con cuenta | Cualquiera | Sin fusión ni traspaso |

**Qué pasa cuando una compra ya pertenece a otro ID** (ajuste del proyecto, uno para todas las apps):

- **Transferir al nuevo ID (por defecto):** el último que compra o restaura se queda con el acceso y el anterior lo pierde. Con dueño anónimo se fusionan (alias).
- **Transferir si no hay suscripciones activas:** solo traspasa si no hay una suscripción activa.
- **Conservar con el ID original:** el otro ID recibe `RECEIPT_ALREADY_IN_USE`.
- **Compartir (heredado):** fusiona los IDs al restaurar; solo para proyectos antiguos.

Avisos de su propia documentación: si se activa seguir compras por notificaciones de las tiendas, algunos ajustes de traspaso pueden dejar a un cliente sin acceso (la compra queda atribuida a un ID por la notificación y el SDK la presenta con otro).

## 2. Estado del cliente (CustomerInfo)

- Se pide con `getCustomerInfo()`; hay caché y se refresca si tiene más de **5 minutos**, solo cuando la app lo pide, compra o restaura. No hay refresco en segundo plano.
- **No hay push desde el servidor:** el listener se dispara tras una petición de red del propio dispositivo (salvo la caducidad de un acceso promocional).
- Campos: fecha de la petición, ID original, primera vez visto, versión original de la app (solo iOS), URL de gestión, productos comprados, fechas de caducidad y compra por producto, compras no recurrentes, suscripciones activas y `entitlements`.
- Cada entitlement: identificador, producto, `isActive`, `willRenew`, tipo de periodo (prueba, promocional, introductorio, normal), fechas, caducidad nula = vitalicio, tienda, `isSandbox`, `unsubscribeDetectedAt`, `billingIssueDetectedAt`, propiedad (comprado o familiar), plan base de Google.
- **Acceso sin red:** quien ya tenía acceso lo conserva con la caché. Además hay «Offline Entitlements»: si el servidor falla al registrar una compra, el SDK concede acceso temporal con las compras locales y la correspondencia producto→entitlement en caché. **No funciona con pagos únicos** (devuelve error) y se desactiva si la app completa las transacciones por su cuenta.
- **Verificación:** existe un error `SIGNATURE_VERIFICATION_FAILED` para respuestas manipuladas (*trusted entitlements*). No verificado cómo funciona.

## 3. Compras

- `purchase(package)` devuelve la transacción y el `CustomerInfo`, y un indicador `userCancelled`.
- El SDK **termina, reconoce y consume** las transacciones solo. Se puede desactivar con `purchasesAreCompletedBy = myApp` (antes «observer mode»): la app compra por su cuenta y el SDK solo observa. Con ello hay que llamar a `syncPurchases()` después de configurar.
- `syncPurchases()` solo ve lo que el dispositivo conoce (en iOS el recibo local, en Android lo que devuelve BillingClient). No recupera el historial completo; para eso existe `POST /receipts` y una importación histórica de Google.
- `restorePurchases()` sigue la política de traspaso del apartado 1.
- Compras pendientes (pedir permiso a los padres, pago en efectivo, autenticación reforzada): error `PAYMENT_PENDING_ERROR`; no se concede acceso todavía.
- Compras no recurrentes: consumibles, no consumibles y suscripciones no renovables se cuentan en el `CustomerInfo`. RevenueCat **no sabe si entregaste el contenido** de un consumible; recomienda un servidor que escuche `NON_RENEWING_PURCHASE`. Un consumible ligado a un entitlement lo da para siempre.

**Errores** (nombres que debemos igualar): `INVALID_APP_USER_ID`, `INVALID_CREDENTIALS`, `INVALID_SUBSCRIBER_ATTRIBUTES`, `NETWORK_ERROR`, `OFFLINE_CONNECTION_ERROR`, `OPERATION_ALREADY_IN_PROGRESS`, `STORE_PROBLEM`, `SIGNATURE_VERIFICATION_FAILED`, `UNEXPECTED_BACKEND_RESPONSE_ERROR`, `UNKNOWN_BACKEND_ERROR`, `UNKNOWN`, `RECEIPT_ALREADY_IN_USE`, `INVALID_RECEIPT`, `MISSING_RECEIPT_FILE`, `INELIGIBLE_ERROR`, `INSUFFICIENT_PERMISSIONS_ERROR`, `PAYMENT_PENDING_ERROR`, `PRODUCT_ALREADY_PURCHASED`, `PRODUCT_NOT_AVAILABLE_FOR_PURCHASE`, `PURCHASE_CANCELLED`, `PURCHASE_INVALID`, `PURCHASE_NOT_ALLOWED`. Reglas: solo `NETWORK_ERROR`, `PURCHASE_CANCELLED` y `STORE_PROBLEM` merecen reintento; tras un fallo se supone que no se cobró, salvo en `STORE_PROBLEM`.

## 4. Atributos del cliente

- Se escriben desde el SDK (`setAttributes`, `setEmail`, `setPhoneNumber`, `setDisplayName`, `setPushToken`) y **no se pueden leer desde el SDK**: la lectura es por API con clave secreta, webhooks e integraciones. Al ser la clave pública, no deben guardar datos sensibles.
- Límites: 50 atributos propios, clave de hasta 40 caracteres (empieza por letra; solo letras, números, `-` y `_`; sin `$`), valor de hasta 500. Borrar = valor nulo o vacío.
- Los que empiezan por `$` están reservados: `$email`, `$displayName`, `$phoneNumber`, `$apnsTokens`, `$fcmTokens`, `$idfa`, `$idfv`, `$gpsAdId`, `$ip`, `$attConsentStatus`, `$adjustId`, `$appsflyerId`, `$firebaseAppInstanceId`, `$mixpanelDistinctId`, `$onesignalId`, `$posthogUserId`, `$customerioId`, `$mparticleId`, `$fbAnonId`, `$amplitudeUserId`, `$kochavaDeviceId`, `$singularDeviceId`, `$tenjinId`, entre otros, y el grupo de atribución (`$mediaSource`, `$campaign`, `$adGroup`, `$ad`, `$keyword`, `$creative`, `$appleAds*`).
- Los identificadores de dispositivo y los de atribución **no se pueden cambiar una vez puestos**.
- Sincronización: al configurar, al pasar a segundo plano y al comprar o restaurar; hay una llamada para forzarla.

## 5. Ofertas, paywalls y centro de clientes

- **Offerings:** el servidor devuelve un conjunto de ofertas con paquetes (`MONTHLY`, `ANNUAL`, `LIFETIME`, `WEEKLY`, etc.); hay una oferta «actual» por cliente, que cambia por experimento o por reglas de segmentación, y **placements** (puntos de la app con su propia oferta). Se cambian sin actualizar la app. Se precargan al arrancar.
- **Paywalls remotos** diseñados en su panel, con componentes nativos por plataforma, salida con oferta de retención y variables propias. Multi-paso desde versiones recientes.
- **Centro de clientes:** autoservicio (cancelar, restaurar, soporte, reembolso y cambio de plan solo en iOS).
- Son funciones de pago en RevenueCat (el centro de clientes, solo en planes Pro y Enterprise).

## 6. Webhooks y plataformas

- Eventos: `INITIAL_PURCHASE`, `RENEWAL`, `CANCELLATION`, `UNCANCELLATION`, `NON_RENEWING_PURCHASE`, `SUBSCRIPTION_PAUSED`, `EXPIRATION`, `BILLING_ISSUE`, `PRODUCT_CHANGE`, `SUBSCRIPTION_EXTENDED`, `REFUND_REVERSED`, `TRANSFER`, `TEMPORARY_ENTITLEMENT_GRANT`, `TEST`, entre otros. `TRANSFER` solo se manda al usuario destino.
- SDK para iOS, Android, Flutter, React Native, Kotlin Multiplatform, Capacitor, Cordova, Unity y Web. Paywalls: iOS 15+, Android 7+.

## 7. Dónde podemos hacerlo mejor

| Punto | RevenueCat | Propuesta nuestra |
|---|---|---|
| **ID anónimo tras reinstalar** | Se pierde | Guardarlo en el Keychain (iOS), que sobrevive a la reinstalación, y en Block Store/copias de seguridad (Android). La restauración pasa a ser la excepción. |
| **Traspaso entre cuentas** | Ajuste global del proyecto, silencioso: el anterior pierde acceso sin más | Ajuste **por app**, con registro del traspaso (`TRANSFER` y quién lo hizo) y operación de administración para **deshacerlo** (hoy nada mueve un enlace equivocado, ni una `sk_`). |
| **Compra ya enlazada a otro** | Depende del ajuste | Por defecto: un anónimo pasa a su cuenta; entre cuentas reales se transfiere solo con prueba de la tienda y aviso al panel. Nunca se pierde un acceso sin dejar rastro. |
| **Identificación en la compra** | `appAccountToken` opcional | Enviarlo siempre a Apple (UUID derivado del ID, con tabla de correspondencia en el servidor) y `obfuscatedAccountId` a Google, para que la notificación de la tienda y el SDK coincidan sin pisarse. |
| **Acceso sin red con pagos únicos** | No lo soporta | Sí: StoreKit 2 y Play Billing validan localmente la propiedad de no consumibles y vitalicios. |
| **Respuestas verificadas** | Opcional («trusted entitlements») | Respuestas del servidor firmadas por defecto; el SDK rechaza una respuesta manipulada. |
| **Caché** | 5 min, solo a petición | Misma base, más refresco al volver a primer plano y tras cada compra, con ETag (ya existe en el servidor) para no gastar datos. |
| **Cola de compras** | Reintentos internos | Cola **duradera** en disco: ninguna compra termina en la tienda sin quedar registrada en el servidor, aunque no haya red o se cierre la app. Es idempotente. |
| **Observer mode** | Sí, con su ajuste | Sí. Es la vía de migración más corta: la app sigue comprando como ahora y solo añade el SDK. |
| **Atributos** | Escritura en el SDK, límites fijos | Los mismos límites y claves reservadas (para migrar sin cambios), más lectura con `sk_` desde el panel y la API. |
| **Diagnóstico** | Registro de logs | Registro de logs más un identificador de la última petición en cada error, para buscarlo en el panel de eventos. |
| **Licencia y alojamiento** | Servicio cerrado | Código abierto y autoalojable: el cliente puede apuntar a su propio servidor con una sola URL. |

## 8. Lo que ya tenemos y lo que falta

- **Servidor, hecho:** `POST /v1/purchases` (compra verificada por la tienda, primer enlace gana), `GET /v1/customers/:id` con ETag, importación por lotes, notificaciones de Apple y Google, reconciliación, webhooks salientes.
- **Servidor, falta:** IDs anónimos y su unión al iniciar sesión; política de traspaso por app; operación para deshacer un enlace; tabla de correspondencia para `appAccountToken`; atributos del cliente; ofertas y paquetes; respuestas firmadas; evento `TRANSFER`.
- **Cliente, falta todo:** configurar, iniciar y cerrar sesión, información del cliente con listener, comprar, restaurar, sincronizar, cola duradera, caché, atributos.
- **Decisión pendiente:** plataformas y orden (Swift, Kotlin, Flutter, React Native, web). Propuesta para «universal»: un **contrato único** (`docs/sdk/contrato.md`, con los endpoints, los errores y un conjunto de pruebas de conformidad en JSON) y, sobre él, un cliente por plataforma. Así los comportamientos no divergen.
- **Fuera de alcance por ahora:** paywalls remotos, centro de clientes y experimentos. Son funciones de producto aparte.
