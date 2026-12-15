# Propuesta: un panel más visual e interactivo

> **Histórico.** Investigación previa al rediseño del panel. Lo que se construyó está en [panel/arquitectura.md](panel/arquitectura.md) y [panel/pantallas.md](panel/pantallas.md).

Estado (11/12/2026): fases 1 y 2 hechas. Faltan la salud de los webhooks por horas y la fase 3. `events.original_tx_id` no hizo falta: la línea de vida usa `subscription_events`.

## Qué hacen los demás

- **RevenueCat** ([charts](https://www.revenuecat.com/docs/dashboard-and-metrics/charts)):
  - suscripciones activas y su movimiento;
  - pruebas gratuitas, MRR y ARR, ingresos, cancelaciones, retención;
  - explorador de cohortes (por fecha de primera aparición) y de predicciones;
  - LTV realizado.
- **Adapty** ([analytics](https://adapty.io/docs/analytics)):
  - gráficas de ingresos, suscripciones, pruebas gratuitas y **cobros fallidos**;
  - cohortes por fecha de instalación, retención y LTV;
  - predicciones de LTV a 3–24 meses.
- **Cohortes en general** (FastSpring, Paddle, Metabase):
  - mapa de calor con una fila por mes de inicio y porcentaje sobre el tamaño inicial;
  - color de mejor a peor;
  - el tamaño de la cohorte se muestra junto a la tasa;
  - separan la baja voluntaria de la involuntaria (fallo de cobro).

Lo que tienen todos: métricas a lo largo del tiempo y cohortes. Lo que casi nadie enseña bien, y nosotros podemos: **qué va a pasar en los próximos días** (renovaciones, riesgo, cobros a punto de perderse) y **la historia de cada cliente**.

## Qué podemos dibujar con lo que ya guardamos

| Visual | Datos | Interacción |
|---|---|---|
| **Calendario de renovaciones** (próximos 30–60 días, intensidad = dinero) | `expires_at` + `auto_renew` + precio | Clic en un día → lista de clientes |
| **Clientes en riesgo**: barras con cuenta atrás hasta que pierden el acceso | Gracia, reintento de cobro, canceladas que caducan pronto | Clic → ficha; enlace para arreglar el pago |
| **Mapa de la base**: tienda → producto → estado (sunburst o treemap) | `subscriptions` | Clic en un sector → filtra todo el panel |
| **Embudo de cobros fallidos**: fallidos → recuperados / perdidos / abiertos, con dinero | `billing_issues` | Cambio 30/90/365 días |
| **Actividad de las tiendas**: avisos por día, apilados por tipo (renovaciones, bajas, reembolsos…) | `events.received_at` (ya hay historia) | Zoom temporal; clic → lista de avisos |
| **Salud de los webhooks**: entregados, reintentos y fallidos por hora | `webhook_events` | Clic → reenviar |
| **Línea de vida del cliente**: compra, renovaciones, fallos, recuperación, reembolso… | Avisos de esa compra | Clic en un punto → contenido del aviso |

## Qué necesita datos nuevos (pequeños)

1. **Fecha de inicio de cada suscripción** (`started_at`: `originalPurchaseDate` en Apple, `startTime` en Google).
   - Permite: altas por día o semana, **cohortes de retención** (mapa de calor) y una reconstrucción aproximada del histórico de activas.
2. **Periodo de cobro del producto** (semanal, mensual, anual), configurable en Productos. En Apple se puede deducir de la duración de la transacción.
   - Permite **MRR y ARR** honestos, y la cascada de MRR: nuevas + renovaciones − bajas ± cambios de plan.
3. **Foto diaria** (`daily_metrics`), calculada por el cron cada día: activas, en riesgo y MRR, por tienda y producto.
   - Permite **tendencias reales** con zoom. Hasta que haya historia, se usa la reconstrucción aproximada del punto 1, indicando que es estimada.
4. **Relacionar cada aviso con su compra** (columna `original_tx_id` en `events`), para la línea de vida sin buscar dentro del JSON.

## Interactividad para todo el panel

- **Filtros globales:** tienda, producto, producción o sandbox y rango de fechas. Se guardan en la URL para poder compartir la vista.
- **Filtro cruzado:** clicar en cualquier gráfica filtra el resto y la tabla de clientes.
- **Buscador rápido** (Ctrl+K): ir a un cliente, una compra o una pantalla.
- **En directo:** se actualiza cada 30 segundos con ETag (no gasta si nada cambia), con un feed animado de eventos recientes.
- **Modo oscuro**, y gráficas que respetan "reducir movimiento".
- **Exportar** cualquier gráfica a CSV o PNG.

## Técnica

- **ECharts**, ya elegido. Cubre calendario, sankey, sunburst y treemap, zoom temporal (`dataZoom`), selección (`brush`) y conjuntos de datos compartidos ([funciones](https://echarts.apache.org/feature.html)).
  - Se carga solo en las pantallas con gráficas, para no pesar en las demás.
  - Wrapper propio de unas 30 líneas; no hace falta `echarts-for-react`.
- **CSP:** ECharts pinta en canvas y no necesita relajar la política. Los tooltips HTML se escapan o usan `richText`, porque los IDs de cliente son texto hostil.
- **Tremor:** solo como estilo (tarjetas e indicadores). Las gráficas, con ECharts, para no tener dos librerías de gráficas.

## Recursos visuales (MuAPI: cuesta dinero, preguntar antes)

Ya tenemos 15 poses del gato. Lo que podría faltar:
- ilustraciones de estado vacío por pantalla, por ejemplo el gato con lupa (búsqueda sin resultados) o arreglando una tarjeta (cobros);
- insignias de logros;
- iconos propios de tienda y estado.

Las pantallas de dinero siguen sin gato.

## Fases propuestas

1. **Visuales con lo que ya hay:** calendario de renovaciones, clientes en riesgo, mapa de la base con filtro cruzado, actividad de las tiendas, embudo de cobros, línea de vida del cliente, filtros globales y Ctrl+K.
2. **Datos nuevos:** `started_at`, periodo del producto, `events.original_tx_id` y la foto diaria. Con ellos, MRR y ARR, cascada de MRR, altas, cohortes y tendencias.
3. **Detalles:** en directo, modo oscuro, exportar y las ilustraciones nuevas con MuAPI, si se aprueba.
