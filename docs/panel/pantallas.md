# Panel: pantallas

Qué muestra cada pantalla, de dónde salen los datos y qué es real o estimado. El diseño sigue las maquetas de `docs/codex/designs`, numeradas del 1 al 8 (esa carpeta no se sube al repositorio). Donde la maqueta mostraba algo que no existe, se cambió por el comportamiento real (lista al final).

## 1. Acceso (`Login`, `main.tsx`)
- Campo para la clave secreta. Solo acepta `sk_`; una `pk_` muestra su propio mensaje.
- La clave se comprueba con `GET /v1/app` antes de guardarla. El aviso de error solo aparece tras una clave no válida.
- Avisos honestos: "la clave solo vive en esta pestaña" y la línea de seguridad del pie (credenciales cifradas, claves guardadas como hash).
- Otras apps se añaden después desde el menú (ver [arquitectura](arquitectura.md#varias-apps-en-el-mismo-panel)).

## 2. Resumen (`pages/Overview.tsx`)
Datos: `/v1/metrics/subscriptions`, `/v1/metrics/overview`, `/v1/metrics/daily?days=90`, `/v1/metrics/activity` y `/v1/app`.

- **Filtros** (en la URL): tienda, producto, estado y entorno, y "Quitar filtros".
- **Indicadores:** MRR estimado (por tienda y moneda), suscripciones con acceso, en riesgo y pruebas gratuitas.
  - Las minigráficas y el "vs. hace 30 días" salen de las fotos diarias, **solo en Producción y sin filtros** (las fotos no tienen filtros), comparando con la foto de exactamente 30 días antes. Si no hay foto, no se muestra la comparación.
- **Suscripciones con acceso (90 días):** línea real desde que hay fotos diarias; antes, una estimación en trazo discontinuo, reconstruida a partir de inicio y fin de cada compra y rotulada como tal.
- **Mapa de la base:** anillo doble tienda → producto, con el total en el centro. La leyenda lleva los porcentajes; pulsar filtra.
- **Actividad diaria:** barras apiladas por tipo de evento, de 30 o 90 días, con los totales en la leyenda. Datos de `subscription_events`.
- **Renovaciones previstas:** 8 semanas con flechas para avanzar, número de renovaciones por semana (el importe, en el título). Pulsar lista los clientes.
- **Clientes en riesgo:** seis filas con su gravedad según los días que quedan: Crítico (≤ 2), Alto (≤ 4), Medio (≤ 7).
- **Retención estimada (cohortes):** mapa de calor de 6×6 meses, calculado a partir de inicio y fin de cada compra (es una estimación, no un historial de cobros).
- **Revisión con las tiendas:** estado por tienda (última ejecución, error, total recuperado), botón "Revisar ahora" (`POST /v1/reconcile`) y enlace a los webhooks fallidos.

## 3. Clientes (`pages/Customers.tsx`, `Customers`)
Datos: `/v1/metrics/subscriptions`, y `/v1/metrics/daily` para las tendencias.

- **Indicadores:** total de compras, con acceso, sin usuario y última actualización (con botón de recarga). Las tendencias se comparan con las fotos de producción (`production_total`, `no_user`), así que solo se muestran en Producción.
- **Búsqueda** por ID de cliente o de compra. Filtros por estado, tienda y producto, todos en la URL.
- **Tabla:** cabeceras que ordenan, 25 filas por página con "Cargar más", y menú de cada fila para copiar los IDs.
- Si la búsqueda no encuentra nada, ofrece abrir la ficha con ese ID exacto.

## 4. Ficha de cliente (`Customer`)
Datos: `/v1/customers/:id` (la misma respuesta que ven las apps) y `/v1/customers/:id/history`.

- **Indicadores:** ID (con copiar), número de accesos, estado principal y tiendas.
- **Aviso de cobro fallido**, con enlace a Cobros fallidos.
- **Accesos:** una tarjeta por acceso, con notas de margen de renovación y de gracia.
- **Línea de vida:** cada evento con su icono y su etiqueta. Los recuperados por la revisión o el barrido se marcan como "Detectado por revisión".
- **Compras:** una tarjeta por compra (`original_tx_id`), con el JSON desplegable y copiable.

## 5. Eventos (`pages/Events.tsx`)
Pestañas en la URL (`tab=webhooks`).

- **Avisos de las tiendas** (`/v1/events?days=`): filtro de 7, 30, 90 días o todo, y orden por fecha. Los tipos se traducen al español: avisos de Apple por nombre, de Google por número (`SUBSCRIPTION_n`), `VOIDED_PURCHASE` y `ONE_TIME_PRODUCT`; los desconocidos se muestran tal cual. Lleva la marca "Aplicado". El panel lateral "Detalle del aviso" muestra el JSON verificado con botones de copiar.
- **Webhooks** (`/v1/webhook/events`): filtro por estado (en la URL) y "Reenviar" en los no entregados.

## 6. Cobros fallidos (`pages/Recovery.tsx`)
Datos: `/v1/metrics/billing?days=` (30, 90 o 365 días, en la URL).

- **Indicadores:** cobros fallidos, recuperados, perdidos, abiertos y tasa de recuperación. Cada uno con su comparación frente al periodo anterior de la misma duración ("vs. N d antes") y una minigráfica acumulada.
- **Resultado de recuperación:** barra segmentada recuperados / perdidos / abiertos, con leyenda.
- **Dinero:** tabla por tienda y moneda (recuperado, perdido y porcentaje). Sin fila de total, porque no se suman tiendas ni monedas; nota sobre impuestos (Google sin impuestos, Apple no lo indica).
- **Evolución:** líneas acumuladas con etiquetas al final que no se solapan (`labelLayout`). Cuadran siempre con los indicadores, porque la serie diaria cuenta los mismos episodios.

## 7. Productos (`pages/Products.tsx`)
Datos: `/v1/app` (productos) y `/v1/metrics/subscriptions` (cuántos clientes con acceso tiene cada producto).

- **Tabla:** tienda con logo, ID del producto, accesos como etiquetas de color (color fijo por nombre), "N con acceso", editar (rellena el formulario) y Quitar (con confirmación).
- **Formulario:** tienda, ID del producto y accesos como etiquetas: coma o Enter crea una. "Guardar" **sustituye** todos los accesos del producto. Aviso: en pagos únicos, asociar solo productos no consumibles.

## 8. Ajustes (`pages/Settings.tsx`)
- **App:** nombre, bundle ID de Apple, package de Google y margen de renovación (deslizador y número), con su explicación.
- **Webhook:** URL; el secreto se ve enmascarado y solo se muestra entero justo después de crearlo. Botones "Enviar prueba", "Cambiar URL y secreto" y "Quitar webhook", con confirmación.
- **Apariencia:** tema (Sistema / Claro / Oscuro), modo serio y qué gato aparece (Aleatorio o uno fijo). Ver [arquitectura](arquitectura.md#apariencia-tema-modo-serio-y-gatos).
- **Credenciales de las tiendas:**
  - **Apple:** archivo .p8, Key ID e Issuer ID, y la URL de avisos para App Store Connect, con copiar.
  - **Google:** JSON de la cuenta de servicio y URL de push de Pub/Sub, con copiar (recuerda activar las notificaciones de compra única).
  - El estado "Configurada / Sin configurar" sale de los metadatos; los secretos nunca vuelven al navegador.
- **Claves de API:** generar `pk_` y `sk_` (se muestran una vez) y revocar pegando la clave, con confirmación.

## Todas las apps (`pages/AllApps.tsx`)
Ver [arquitectura](arquitectura.md#varias-apps-en-el-mismo-panel): totales de producción con su desglose por app, tabla de apps y selector de app para el resto de pantallas.

## Cambios respecto a las maquetas
- El bloque de usuario ("nombre · Administrador") es la **app** y "Clave secreta": no hay cuentas todavía.
- La campana solo muestra avisos reales: webhooks fallidos, cobros fallidos abiertos y errores de revisión.
- No hay enlaces de Seguridad, Soporte ni Documentación hasta que existan.
- El secreto del webhook no se puede volver a ver.
- "Activo" en Productos → "N con acceso" (un producto no tiene estado propio).
- "Transacciones" en la ficha → "Compras"; sin código de acceso inventado ni minigráfica de accesos.
- Sin fila de total en la tabla de dinero.
- Paleta de gráficas oscurecida para distinguirse con daltonismo.
