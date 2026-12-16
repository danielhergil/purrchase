<div align="center">

<img src="dashboard/public/hero-sentado.png" alt="La mascota de Purrchase, un gato naranja" width="170">

# Purrchase

**Suscripciones in-app sin alquilar tu negocio.**<br>
Una alternativa open source a RevenueCat: autoalójala hoy; y una versión alojada si hay demanda.

[![Servidor: AGPL-3.0](https://img.shields.io/badge/servidor-AGPL--3.0-c2410c)](LICENSE)
[![SDK: Apache-2.0](https://img.shields.io/badge/SDK-Apache--2.0-15803d)](sdk/LICENSE)
[![Estado: pre-lanzamiento](https://img.shields.io/badge/estado-pre--lanzamiento-b45309)](docs/hoja-de-ruta.md)
[![Node 22](https://img.shields.io/badge/node-22%2B-339933)](docs/empezar.md)
[![Kotlin Multiplatform](https://img.shields.io/badge/SDK-Kotlin%20Multiplatform%20%2B%20Swift-7f52ff)](docs/sdk/arquitectura.md)
[![Versiones de Swift](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dswift-versions)](https://swiftpackageindex.com/danielhergil/purrchase-ios)
[![Plataformas](https://img.shields.io/endpoint?url=https%3A%2F%2Fswiftpackageindex.com%2Fapi%2Fpackages%2Fdanielhergil%2Fpurrchase-ios%2Fbadge%3Ftype%3Dplatforms)](https://swiftpackageindex.com/danielhergil/purrchase-ios)

**Español** · [English](README.md)

[Empezar](docs/empezar.md) · [Integrar iOS](docs/recetas/conectar-ios.md) · [Integrar Android](docs/recetas/conectar-android.md) · [Documentación](docs/README.md) · [Hoja de ruta](docs/hoja-de-ruta.md)

</div>

---

Vendes suscripciones con App Store y Google Play. Purrchase recibe esas compras, las **verifica con la tienda**, calcula qué acceso tiene cada cliente y se lo dice a tu app: `pro = true` o `false`. Tú dejas de escribir (y de mantener) la parte más ingrata de una app de pago: renovaciones, reintentos de cobro, reembolsos, cambios de plan, restaurar compras, avisos que llegan tarde o no llegan.

```swift
// iOS: tres líneas y tu app sabe quién paga
try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://tu-servidor")!)
let pro = try await Purrchase.shared.customerInfo().isActive("pro")
```

```kotlin
// Android: la misma API
Purrchase.configure(context, apiKey = "pk_…", serverUrl = "https://tu-servidor")
val pro = Purrchase.shared.customerInfo().isActive("pro")
```

## Por qué existe

- **Tus datos son tuyos.** Autoalójalo y los clientes, ingresos y credenciales de las tiendas viven en tu infraestructura. Exportación completa en cualquier momento.
- **Sin ataduras.** Servidor AGPL, SDK Apache-2.0, API documentada con OpenAPI. Si un día te vas, te llevas todo; si vienes de RevenueCat, hay [guía de migración](docs/migrar-desde-revenuecat.md) e [importador](docs/api.md).
- **Precio previsible.** Autoalojado es gratis. Si además ofrecemos un servicio gestionado ([vota aquí](https://github.com/danielhergil/purrchase/issues/6)), será de tarifa plana, no un porcentaje de lo que factures.
- **Pensado para agentes de código.** Todo se maneja por API y hay una guía para que Claude Code, Codex o Cursor integren y comprueben por ti ([`docs/AGENTS.md`](docs/AGENTS.md)).

## Cómo funciona

```mermaid
flowchart LR
  subgraph app["Tu app"]
    SDK["SDK Purrchase<br/>iOS · Android"]
  end
  subgraph tiendas["Tiendas"]
    A["App Store"]
    G["Google Play"]
  end
  S["<b>Servidor Purrchase</b><br/>verifica · decide el acceso<br/>reconcilia cada hora"]
  W["Tu backend<br/>(webhooks firmados)"]
  P["Panel web"]

  SDK -- "compra" --> S
  A -- "avisos firmados" --> S
  G -- "avisos" --> S
  S -- "consulta y revisa" --> A
  S -- "consulta y revisa" --> G
  S -- "pro = true" --> SDK
  S --> W
  S --> P
```

Dos vías, una sola verdad. El SDK cuenta cada compra en cuanto ocurre; las tiendas avisan por su cuenta; y una **reconciliación horaria** consulta a las tiendas por si algún aviso se perdió. Cada compra se verifica criptográficamente (la firma de Apple, la API de Google) antes de dar acceso, y repetirla no tiene efecto.

## El panel

<p align="center"><img src="docs/img/panel-resumen.jpg" alt="Resumen del panel: MRR, suscripciones con acceso, mapa de la base y actividad diaria" width="100%"></p>

<table>
<tr>
<td width="50%"><img src="docs/img/panel-clientes.jpg" alt="Clientes: búsqueda y estado de cada suscripción"></td>
<td width="50%"><img src="docs/img/panel-cobros.jpg" alt="Cobros fallidos: recuperados, perdidos y dinero por moneda"></td>
</tr>
</table>

*Capturas de la demo (`npm run demo`), con datos inventados. El panel está hoy solo en español; la traducción es el siguiente paso.*

## Qué incluye

| | |
|---|---|
| **Tiendas** | App Store (avisos V2 con verificación de firma, API de estados) y Google Play (suscripciones, pagos únicos, anulaciones, cambios de plan) |
| **Acceso** | Estados reales: activa, periodo de gracia, reintento de cobro, cancelada, expirada, revocada. Accesos (`pro`) enlazados a productos de ambas tiendas |
| **Identidad** | Clientes anónimos, `logIn` que une el historial, política de traspaso entre cuentas y token de cuenta para que los avisos lleguen al cliente correcto |
| **Fiabilidad** | Idempotencia en cada escritura, orden de eventos garantizado, cola de compras en el SDK, reconciliación con las tiendas, sandbox separado de producción |
| **Integración** | Webhooks salientes firmados con reintentos y registro, API de clientes con ETag, exportación de datos, importador de suscriptores existentes |
| **Cobros** | Detección de cobros fallidos con enlace de recuperación, y métrica de dinero recuperado y perdido por moneda |
| **Panel** | Resumen, clientes, eventos y webhooks, cobros fallidos, productos y ajustes; MRR, renovaciones, riesgo y cohortes; varias apps |
| **Seguridad** | Credenciales de las tiendas cifradas (AES-256-GCM), claves públicas y secretas separadas, el servidor nunca devuelve secretos, cabeceras estrictas en el panel |
| **Operación** | Un solo proceso: Node + SQLite, Docker, o Cloudflare Workers + D1. 115 pruebas automáticas |
| **SDK** | Núcleo Kotlin Multiplatform con puentes nativos (Play Billing y StoreKit 2), modo observador para apps que ya compran por su cuenta, estado en Keychain en iOS |

## Pruébalo en 5 minutos

```sh
git clone https://github.com/<owner>/purrchase && cd purrchase
node scripts/init.mjs                      # secretos nuevos en .env
docker compose up -d --build               # sin Docker: ver docs/empezar.md
node scripts/new-app.mjs "Mi app"          # te da tu pk_ y tu sk_
```

Panel en `http://localhost:8080/panel/` (entra con la `sk_`). La guía completa, hasta tu primera compra de sandbox, está en **[docs/empezar.md](docs/empezar.md)**.

## Integra tu app

| Plataforma | Guía | Requisitos |
|---|---|---|
| iOS (Swift, StoreKit 2) | [conectar-ios](docs/recetas/conectar-ios.md) | iOS 15 o posterior |
| Android (Kotlin, Play Billing 8) | [conectar-android](docs/recetas/conectar-android.md) | minSdk 24 |

Si tu app ya compra por su cuenta, usa el **modo observador**: el SDK solo lee lo que el usuario posee y no toca tu flujo de compra.

## Para agentes de código

Purrchase se puede manejar entera por API y dice por sí misma qué le falta:

```sh
curl -H "Authorization: Bearer $SK" https://tu-servidor/v1/check
# → cada punto en ok | missing | recommended, con la llamada exacta para arreglarlo
```

[`docs/AGENTS.md`](docs/AGENTS.md) explica el orden de trabajo y qué pasos solo puede hacer una persona (cuentas de Apple y Google); [`docs/llms.txt`](docs/llms.txt) y [`docs/openapi.yaml`](docs/openapi.yaml) son la referencia legible por máquinas.

## Comparado con RevenueCat

Honestidad por delante: RevenueCat lleva años de ventaja. Esto es lo que hay hoy.

| | Purrchase | RevenueCat |
|---|:-:|:-:|
| Código abierto y autoalojable | ✅ | ❌ |
| Datos y credenciales en tu infraestructura | ✅ | ❌ |
| App Store y Google Play | ✅ | ✅ |
| Webhooks, exportación, importador | ✅ | ✅ |
| Panel con MRR, cohortes y cobros fallidos | ✅ | ✅ |
| SDK iOS y Android | ✅ | ✅ |
| SDK Flutter, React Native, Unity | ⏳ | ✅ |
| Ofertas y paywalls remotos | ⏳ | ✅ |
| Compras web (Stripe) | ⏳ | ✅ |
| Experimentos A/B | ❌ | ✅ |
| Servicio gestionado con registro ([¿te interesa?](https://github.com/danielhergil/purrchase/issues/6)) | ⏳ | ✅ |

✅ hecho · ⏳ previsto, ver [hoja de ruta](docs/hoja-de-ruta.md) · ❌ sin planes por ahora

## Estado

**Pre-lanzamiento.** El servidor, el panel y los dos SDK funcionan de punta a punta con compras reales de sandbox en iPhone y de Google Play en Android. Los SDK están publicados: Android/JVM/KMP como `io.github.danielhergil:purrchase-core:0.1.0` en Maven Central, e iOS con Swift Package Manager desde [`purrchase-ios`](https://github.com/danielhergil/purrchase-ios). Todavía no hay servicio gestionado con registro ([dinos si lo quieres](https://github.com/danielhergil/purrchase/issues/6)), y los avisos en tiempo real de Google (Pub/Sub) están aparcados (hasta una hora de retraso). La lista completa, con fechas, está en [`docs/hoja-de-ruta.md`](docs/hoja-de-ruta.md) y las simplificaciones deliberadas en [`docs/limitaciones.md`](docs/limitaciones.md).

## Estructura del repositorio

```
src/          servidor (Hono + TypeScript): API, verificación, reconciliación, webhooks
dashboard/    panel web (React, Tailwind, ECharts)
sdk/          SDK: núcleo Kotlin Multiplatform, puente Swift, apps de ejemplo
migrations/   esquema SQL (D1 / SQLite), se aplica solo al arrancar
docs/         documentación (índice en docs/README.es.md; en inglés, docs/README.md)
scripts/      init, new-app, demo, build-xcframework
test/         115 pruebas del servidor
```

## Documentación

[Índice completo](docs/README.es.md) · [Arquitectura](docs/arquitectura.md) · [API](docs/api.md) · [Modelo de datos](docs/servidor/modelo-de-datos.md) · [Apple](docs/servidor/apple.md) · [Google](docs/servidor/google.md) · [Webhooks](docs/webhooks.md) · [Seguridad](docs/servidor/seguridad.md) · [Migrar desde RevenueCat](docs/migrar-desde-revenuecat.md)

## Contribuir

Se agradecen incidencias y pull requests: lee [CONTRIBUTING.md](CONTRIBUTING.md) (en inglés). Las vulnerabilidades se informan en privado ([SECURITY.md](SECURITY.md)).

## Licencia

- **Servidor y panel** (`src/`, `dashboard/`, `migrations/`): [AGPL-3.0](LICENSE). Puedes usarlo y autoalojarlo libremente; si lo ofreces como servicio, publica tus cambios.
- **SDK** (`sdk/`): [Apache-2.0](sdk/LICENSE), para que puedas meterlo en tu app sin contagiar tu código.

*Purrchase es un proyecto independiente, sin relación con RevenueCat, Apple ni Google. Las marcas citadas son de sus propietarios.*
