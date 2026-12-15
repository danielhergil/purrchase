# Migrar desde RevenueCat

*[English version](en/migrating-from-revenuecat.md)*

Esta guía refleja lo que el servidor permite hoy. Lo que falta está al final, para no prometer más de lo que hay.

## Equivalencias

| RevenueCat | Aquí |
|---|---|
| Project / App | App (`POST /v1/admin/apps`), con su `apple_bundle_id` y su `google_package_name` |
| Public / Secret API key | `pk_…` (en la app) y `sk_…` (en tu servidor) |
| Entitlement | Entitlement: el nombre que tú elijas (`pro`), asignado a productos con `PUT /v1/products/...` |
| Product | Producto de la tienda, por su ID tal cual (`pro_mensual`) |
| App User ID | `app_user_id`: el `appAccountToken` en Apple y el `obfuscatedAccountId` en Google, que tu app pasa al comprar |
| `GET /subscribers/{id}` | `GET /v1/customers/:id` (formato en [API](api.md)) |
| Webhooks de RevenueCat | Webhooks firmados con los mismos nombres de evento donde significan lo mismo ([webhooks](webhooks.md)); cambian el formato del cuerpo y la firma |
| Offerings / Paywalls / Experiments | No hay equivalente, ni está previsto para la fase 1 |

## Pasos

1. **Crea la app y guarda sus claves.** Ver [Desarrollo](desarrollo.md#dar-de-alta-una-app).
2. **Asigna productos a entitlements:** copia la tabla de productos de RevenueCat, una llamada `PUT /v1/products/:store/:productId` por producto.
3. **Sube las credenciales:**
   - En Apple, la clave .p8 de la App Store Server API (`PUT /v1/credentials/app_store`). Es la misma que usa RevenueCat; puedes reutilizarla.
   - En Google, el JSON de la cuenta de servicio (`PUT /v1/credentials/google_play`).
4. **Notificaciones en paralelo:**
   - **Apple:** en App Store Connect hay una URL de producción y otra de sandbox, pero las notificaciones V2 solo van a una URL por entorno. Si RevenueCat ocupa la de producción, la opción habitual es probar primero en sandbox y cambiar la de producción el día del corte.
   - **Google:** Pub/Sub admite varias suscripciones sobre el mismo tema. Añade una suscripción push con nuestro `google_push_path` y RevenueCat seguirá recibiendo la suya.
5. **Cambia la app** para que identifique al usuario al comprar, con el mismo ID que ya usabas en RevenueCat:
   - en StoreKit 2, `appAccountToken` (un UUID);
   - en Google Billing, `setObfuscatedAccountId`.

   Si tus App User IDs de RevenueCat no son UUID, necesitarás una tabla de equivalencias en tu servidor para Apple.
6. **Lee los accesos** con `GET /v1/customers/:id` usando la `pk_`. La respuesta lleva ETag, así que puedes consultarla a menudo sin descargar nada si no ha cambiado.
7. **Corte:** mueve la URL de producción de Apple a la nuestra y sube la .p8.
   - La primera reconciliación con Apple pide el historial completo de los últimos 30 días, no solo las entregas fallidas. Así se cargan los suscriptores que hayan tenido actividad en ese periodo, aunque esos avisos los recibiera RevenueCat.
   - Si la cola es grande, se completa en varias ejecuciones horarias.
   - Las siguientes ejecuciones solo piden las notificaciones que Apple no consiguió entregar.

8. **Importa a los suscriptores existentes** con `POST /v1/import` ([API](api.md#post-v1import-sk_)). Si no, un suscriptor anual sin actividad reciente no aparecería hasta su siguiente renovación.
   - **Apple:** la exportación de transacciones de RevenueCat ("Scheduled Data Exports", feed *Transactions*) trae lo necesario:
     - `store` = `app_store`;
     - `original_store_transaction_id`: el ID que se importa;
     - `rc_original_app_user_id`: el usuario.

     Se importan suscripciones y compras vitalicias. Los consumibles responden `not_tracked`.
   - **Google:** esa exportación solo trae el número de pedido (`orderId`), no el *purchase token*, y la API de Google necesita el token. Un número de pedido responde `invalid_id`. Opciones:
     - sacar los tokens de tu propio backend, si los guardabas;
     - esperar a la siguiente notificación de cada suscripción (renovación, cancelación…);
     - que la app envíe a tu servidor el token de sus compras activas (Billing Library, `queryPurchasesAsync`) y tu servidor lo importe.
   - **Usuarios anónimos:** si en RevenueCat tenían un ID anónimo (`$RCAnonymousID:…`), tu app tendrá que consultar con ese mismo ID o con su equivalente en tu sistema.

   ```js
   // node importar.mjs transactions.csv   (variables de entorno: URL del servidor y SK)
   import { readFileSync } from "node:fs";
   const [head, ...rows] = readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => l.split(","));
   const col = (r, name) => r[head.indexOf(name)];
   const byId = new Map(); // una fila por renovación: una importación por suscripción
   for (const r of rows) if (col(r, "store") === "app_store")
     byId.set(col(r, "original_store_transaction_id"), { store: "app_store", id: col(r, "original_store_transaction_id"), app_user_id: col(r, "rc_original_app_user_id") });
   const items = [...byId.values()];
   for (let i = 0; i < items.length; i += 5) {
     const res = await fetch(`${process.env.URL}/v1/import`, { method: "POST",
       headers: { authorization: `Bearer ${process.env.SK}`, "content-type": "application/json" },
       body: JSON.stringify({ items: items.slice(i, i + 5) }) });
     for (const r of (await res.json()).results) if (r.result !== "imported") console.log(r);
   }
   ```
   - El CSV se lee de forma ingenua, sin comillas; para uno real usa una librería de CSV.
   - Los nombres de columna salen de la documentación de RevenueCat; no lo he probado con un archivo real.

## Lo que aún falta para una migración completa

- **SDKs:** de momento se usa la API directamente.
- **Compras de Google desde la exportación de RevenueCat:** ver el paso 8.
- **Productos únicos de Google** (compras que no son suscripción): las compras nuevas dan acceso vitalicio si en Play Console están activadas las notificaciones de productos de compra única. Las anteriores al corte no se pueden importar todavía (`/v1/import` no las admite). Asocia a un acceso solo productos no consumibles.

## Salir de aquí

- **Exportación completa:** `GET /v1/export/:table` (`products`, `subscriptions`, `events`), paginada. Ver [API](api.md).
- **Autoalojado:** la base de datos es un único archivo SQLite. Copiarlo ya es una exportación completa.
- **Lo que nunca se exporta:** las claves de API y las credenciales de las tiendas.
