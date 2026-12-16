# Documentación

*[English](README.md) · Español*

Alternativa open source a RevenueCat: un servidor que recibe las compras de App Store y Google Play, calcula qué acceso tiene cada cliente y se lo dice a la app (y, si quieres, a tu servidor). Se autoaloja (Node, Docker o Cloudflare Workers). Si hay demanda, quizá lo ofrezcamos también como servicio: [incidencia #6](https://github.com/danielhergil/purrchase/issues/6).

**Purrchase** es el nombre elegido (14/12/2026). Antes se llamaba "open-cats", descartado porque choca con OpenCATS, un proyecto conocido de código abierto. En el panel el nombre sale de una sola constante (`BRAND` en `dashboard/src/nav.ts`).

**English:** [getting started](en/getting-started.md), [iOS](en/connect-ios.md), [Android](en/connect-android.md) and [agent guide](en/AGENTS.md), [architecture](en/architecture.md), [API](en/api.md), [data model](en/data-model.md), [Apple](en/apple.md), [Google Play](en/google.md), [webhooks](en/webhooks.md), [security](en/security.md), [migrating from RevenueCat](en/migrating-from-revenuecat.md) and [limitations](en/limitations.md). The rest is in Spanish for now.

**Para empezar a autoalojar:** [empezar.md](empezar.md).

**Licencias:** servidor y panel AGPL-3.0 (`LICENSE`), SDKs Apache-2.0 (`sdk/LICENSE`).

## Estado a 14 de diciembre de 2026

| Área | Estado |
|---|---|
| Investigación (mercado, infraestructura, marca) | Hecha: tres informes en `reports/` |
| Fase 0: pruebas técnicas | Aprobada: verificación de Apple en Workers y escritura idempotente en D1 |
| Servidor | Apple y Google Play (suscripciones y pagos únicos), revisión periódica de las dos tiendas, importación, API de clientes y de administración, credenciales cifradas, webhooks firmados, cobros fallidos, margen de renovación. Node, Docker y Workers (desplegado en el plan gratuito) |
| Panel | 8 pantallas según las maquetas, gráficas interactivas, varias apps y vista "Todas las apps" |
| SDK | Núcleo Kotlin Multiplatform con puentes Android (compras reales) e iOS (compras de sandbox en un iPhone: compra, renovación, restauración). Publicados: Maven Central (Android) y `purrchase-ios` (Swift Package Manager) |
| Pruebas | 116 automáticas, todas pasan; importación real de Apple comprobada contra RevenueCat |
| Sin hacer | Aviso real de Apple en producción (en sandbox ya llegan), prueba real con Google, Stripe, Flutter y React Native, cuentas de usuario y revisión de la marca |

## Índice

### Para agentes de código
- [AGENTS.md](AGENTS.md): cómo operar la herramienta entera, qué pasos son humanos y cómo comprobar que has terminado
- [llms.txt](llms.txt), [openapi.yaml](openapi.yaml)
- Recetas: [conectar iOS](recetas/conectar-ios.md), [conectar Android](recetas/conectar-android.md)
- [iOS en el Mac: guía completa](ios-mac/README.md): pasos humanos y de agente para la primera compra real de sandbox
- SDK: [arquitectura](sdk/arquitectura.md), [contrato](sdk/contrato.md), [publicar iOS](sdk/publicar-ios.md), [investigación](sdk/investigacion-revenuecat.md)

### Para empezar
- [Arquitectura](arquitectura.md): visión general, principios y ciclo de vida de un cambio.
- [Desarrollo](desarrollo.md): requisitos, arrancar, demo y alta de datos.
- [Pruebas](pruebas.md): cómo están hechas y qué cubren.

### Servidor
- [Modelo de datos](servidor/modelo-de-datos.md): tablas, columnas, migraciones e invariantes.
- [Estado y acceso](servidor/estado-y-acceso.md): cómo se guarda cada dato y cómo se decide el acceso; periodo, fase y MRR.
- [App Store](servidor/apple.md): verificación, avisos, API de Apple, importación y revisión periódica.
- [Google Play](servidor/google.md): avisos por Pub/Sub, suscripciones, pagos únicos, cambios de plan y revisión.
- [Eventos y métricas](servidor/eventos-y-metricas.md): transiciones, historial, cobros fallidos, cron y rutas de métricas.
- [Seguridad](servidor/seguridad.md): claves, cifrado, avisos entrantes, webhooks y panel.
- [Ejecución](servidor/ejecucion.md): Node, Docker y Cloudflare Workers; variables de entorno.
- [API](api.md): referencia de los endpoints.
- [Webhooks y recuperación de cobros](webhooks.md): contrato de los webhooks para quien los recibe.

### Panel
- [Arquitectura del panel](panel/arquitectura.md): pila, enrutado, datos, varias apps, gráficas.
- [Pantallas](panel/pantallas.md): qué muestra cada pantalla y de dónde salen los datos.
- [Marca y diseño](marca-y-diseno.md): mascota, colores, tipografía y activos generados.

### Producto y decisiones
- [Decisiones](decisiones.md): qué se ha decidido, cuándo y por qué.
- [Hoja de ruta](hoja-de-ruta.md): qué está hecho y qué viene ([en inglés, resumida](roadmap.md)).
- [Limitaciones conocidas](limitaciones.md): simplificaciones deliberadas y cómo mejorarlas.
- [Migrar desde RevenueCat](migrar-desde-revenuecat.md): equivalencias y pasos.
- [Fase 0: pruebas técnicas](fase-0-spikes.md): resultados medidos.
- [Propuesta de panel visual](propuesta-panel-visual.md): investigación previa al rediseño (histórico).

## Estructura del repositorio

```
docs/            esta documentación (docs/codex/: maquetas y notas de diseño, fuera del repositorio)
src/             servidor (Hono + TypeScript, sin compilar)
migrations/      esquema SQL, el mismo para D1 y SQLite
test/            pruebas (node --test) y generador de certificados falsos
dashboard/       panel (React + Vite + Tailwind + ECharts)
scripts/         demo.ts: base de datos de demostración
certs/           Apple Root CA G3 (raíz de confianza real)
brand/           mascota, recortes y scripts de MuAPI (generado/: prompts y costes)
spikes/          pruebas técnicas de la fase 0 (referencia, no producción)
reports/         informes de investigación
research_notes/  notas en bruto de la investigación
data/            (fuera del repositorio) bases de datos y claves locales: demo y entorno de pruebas
```

## Glosario

| Término | Significado |
|---|---|
| App | Una app de un cliente, con su parte de iOS y de Android. Equivale a un *proyecto* de RevenueCat |
| Acceso (entitlement) | Lo que desbloquea una compra, por ejemplo `pro` |
| Compra | Una suscripción o un pago único. Se identifica por `original_tx_id` (Apple: `originalTransactionId`; Google: purchase token) |
| Aviso | Notificación que manda la tienda (Apple: App Store Server Notifications V2; Google: RTDN por Pub/Sub) |
| Revisión periódica | Tarea horaria que recupera lo que las tiendas no avisaron (en el código, *reconcile*) |
| Barrido | Tarea que anuncia las caducidades que ocurrieron sin aviso (*sweep*) |
| Margen de renovación | Horas opcionales de acceso extra mientras llega una renovación con retraso |
| `pk_` / `sk_` | Clave pública (para la app) / clave secreta (para servidores y el panel) |
