# SDK: contrato

Lo que el servidor garantiza y lo que cualquier SDK (KMP, web, Flutter…) debe hacer. Los endpoints están detallados en [api.md](../api.md); aquí solo el comportamiento que el cliente tiene que cumplir. Las pruebas de conformidad ([conformidad.json](conformidad.json)) lo ejecutan contra el servidor con `npm run check` (`test/conformance.test.ts`). Contexto: [arquitectura.md](arquitectura.md), [investigacion-revenuecat.md](investigacion-revenuecat.md).

## Configuración (un solo paso)

El SDK se configura con **una llamada**: `configure(publicKey, baseUrl)`. Nada más es obligatorio. La app, los productos y las credenciales de la tienda se preparan en el servidor (panel o API con `sk_`), nunca desde el SDK.

- La clave pública `pk_…` va dentro de la app; solo puede identificar, registrar compras, leer el cliente y escribir atributos.
- Sin `configure`, cualquier otra llamada falla con `ConfigurationError` y dice cómo arreglarlo.

## Identidad

1. Primera ejecución: el SDK genera `$anon_<uuid>` y lo guarda en el almacén seguro.
2. `logIn(id)`: `POST /v1/identify` con `app_user_id` y, si el ID actual era anónimo, `anonymous_id`. Guarda `account_token`.
3. `logOut()`: vuelve a un ID anónimo nuevo.
4. Cada compra lleva `account_token` como `appAccountToken` (Apple) u `obfuscatedAccountId` (Google).
5. Validación local antes de llamar: 1–100 caracteres, sin `/`, fuera de la lista de IDs prohibidos (`guest`, `null`, `undefined`, `0`…). El servidor la repite.

## Compras

- Orden obligatorio: **comprar en la tienda → `POST /v1/purchases` → terminar/reconocer la transacción**. Si el registro falla, la transacción queda en una cola duradera y se reintenta; `503` y errores de red se reintentan con espera creciente, `4xx` no.
- Apple: se envía el `jwsRepresentation` de StoreKit 2. Google: `purchase_token` y `kind`.
- `result: "linked"` y `"already_linked"` son éxito. `409 already_linked` es la política `keep`: el SDK lo muestra como `ReceiptAlreadyInUse` y no reintenta.
- **Restaurar** (el usuario pulsa el botón) = reenviar las transacciones actuales a `/v1/purchases`; el resultado depende de `transfer_policy` de la app.
- **Sincronización automática** (al arrancar, al volver a primer plano): lo mismo pero con `"background": true`. El servidor **nunca** quita una compra a un cliente real en ese modo (`409`, y el SDK lo ignora en silencio): una instalación nueva sin sesión no puede dejar sin acceso al cliente que sí tiene sesión. La lista de compras ya enviadas es por cliente.
- Las compras de Xcode (StoreKit local) no las firma Apple y el servidor las rechaza con 400: se prueba con sandbox.

## Estado del cliente

- `GET /v1/customers/:id` con `If-None-Match`. Se considera caduco a los 5 minutos y solo se refresca cuando se pide.
- Sin red: se usa la última respuesta guardada; no se inventan accesos.
- Los accesos se leen de `entitlements`; `status`, `expires_at` y `billing_issue` son informativos.

## Atributos

`PUT /v1/customers/:id/attributes` con `pk_`. El SDK nunca los lee. Límites y claves reservadas, en [api.md](../api.md#put-v1customersidattributes-pk_-o-sk_-y-get-sk_).

## Errores

Respuesta de error: `{ "error": "…" }` con el código HTTP. El SDK las traduce a nombres estables:

| HTTP | Nombre | Reintentar |
|---|---|---|
| 400 | `InvalidInput` (ID, comprobante, atributo) | no |
| 401 / 403 | `InvalidCredentials` | no |
| 409 `already_linked` | `ReceiptAlreadyInUse` | no |
| 503 | `StoreUnavailable` | sí |
| red / 5xx | `NetworkError` | sí |

## Pensado para agentes de código

Requisito de producto: un agente de código tiene que poder **leer la documentación, entender la herramienta y manejarla** de principio a fin (crear la app, dar de alta productos, subir credenciales, integrar el SDK y comprobar que funciona) sin decisiones manuales. El SDK, además, se configura en un paso.

- **Documentación legible por máquina**: markdown plano, un `llms.txt` / `AGENTS.md` en la raíz del sitio que indique por dónde empezar, y una referencia de API completa (idealmente OpenAPI).
- **Recetas por tarea** ("conectar una app de iOS", "migrar desde RevenueCat"), con pasos copiables y una comprobación al final de cada uno.
- **Todo por API**: lo que se hace en el panel (apps, productos, credenciales, política) tiene su endpoint con `sk_`. Un agente no puede pulsar botones. Lo único que sigue siendo humano es subir el .p8 y aprobar en las tiendas.
- **Comprobación de la integración** (`GET /v1/check`, hecho): una llamada con `sk_` que diga si la app, el bundle id, los productos y las credenciales están bien conectados y qué falta.
- **Errores con pista** (hecho): todo error del servidor lleva `hint` además de `error`; en el SDK, cada error dice qué hacer.

## Pendiente en el servidor

Ofertas y paquetes, respuestas firmadas y límite de frecuencia por clave pública. Ver [limitaciones.md](../limitaciones.md).
