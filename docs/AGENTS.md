# Guía para agentes de código

> English: [en/AGENTS.md](en/AGENTS.md)

Esta herramienta se puede manejar entera por API. Esta guía dice cómo, qué solo puede hacer una persona y cómo saber que has terminado.

## Reglas

1. **Autenticación:** `Authorization: Bearer <clave>`. `sk_…` para gestionar, `pk_…` solo dentro de la app. **Nunca pongas una `sk_` en el código de una app ni en un repositorio.**
2. **Errores:** todo error trae `{ "error", "hint" }`. Lee `hint` antes de reintentar.
3. **Comprobar:** `GET /v1/check` (con `sk_`) dice qué falta y la llamada exacta para arreglarlo. Has terminado cuando devuelve `ok: true` y `sdk.first_purchase` está en `ok`.
4. **Referencia:** [openapi.yaml](openapi.yaml) y [api.md](api.md).
5. **Reintentos:** `503` y errores de red se reintentan; `4xx` no. Repetir una compra ya registrada es seguro.

## Orden de trabajo

1. **Crear la app** (solo quien opera el servidor, con `ADMIN_TOKEN`): `POST /v1/admin/apps`. Las claves salen una sola vez; guárdalas en el gestor de secretos, no en el repositorio.
2. **Configurar** con `sk_`: `PATCH /v1/app` (bundle id o paquete, `transfer_policy`), `PUT /v1/products/:store/:productId` (producto → acceso), `POST /v1/keys {"kind":"pk"}` (la clave de la app).
3. **Integrar el SDK** en la app con la `pk_`: [iOS](recetas/conectar-ios.md), [Android](recetas/conectar-android.md).
4. **Comprobar** con `GET /v1/check`.

## Lo que solo puede hacer una persona

| Paso | Dónde |
|---|---|
| Subir la clave .p8 (`PUT /v1/credentials/app_store`) | la crea en App Store Connect; tú no debes leerla ni pegarla en chats |
| Pegar la URL de notificaciones (la da `/v1/check`) | App Store Connect, información de la app |
| Crear la cuenta de servicio de Google y subir su JSON | Google Cloud y Play Console |
| Crear los productos | App Store Connect y Play Console |
| Compra de sandbox en un dispositivo real | un iPhone o un Android |

Si falta uno de estos pasos, dilo y pide a la persona que lo haga; no lo simules. `GET /v1/check` marca cada uno como `recommended` o `missing`.

## Qué no hay por API

- No hay un endpoint para listar claves; se crean y se borran, pero no se enumeran.
- Crear la app exige el `ADMIN_TOKEN` del operador.
