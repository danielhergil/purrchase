# Pruebas

```bash
npm test         # genera certificados falsos y ejecuta todas las pruebas (node --test)
npm run check    # tipos del servidor + pruebas + tipos del panel
```

Estado a 14/12/2026: **115 pruebas, todas pasan** (Node 22 o posterior). Las líneas `google play api: 503` que salen por consola son esperadas: son de una prueba que simula una caída de Google.

## Cómo están hechas

- **Sin red real:** `createApp` recibe un `fetch` inyectado que simula Apple, Google y los receptores de webhooks; también un reloj (`now`) para avanzar el tiempo.
- **Base de datos real:** SQLite en memoria con las migraciones de verdad (`migrate(openDb(":memory:"))`).
- **Peticiones HTTP completas:** con `app.request()` de Hono, sin levantar servidor (salvo `node.test.ts`).
- **Firmas de Apple falsas pero válidas:** `test/gen-fixtures.sh` crea con openssl una raíz, un intermedio y una hoja con los OID de Apple. `test/helpers.ts` firma avisos (`notification(...)`) y JWS sueltos (`jws(...)`) con esa cadena. La raíz falsa se pasa como ancla, así que se ejecuta la misma verificación que en producción. Hay una prueba aparte que comprueba que el certificado real `certs/AppleRootCA-G3.cer` coincide con la huella fijada.
- **Google simulado:** el servidor OAuth falso comprueba la firma RS256 del JWT de la cuenta de servicio; las respuestas de `subscriptionsv2` y `purchases.products` siguen la forma documentada (enumeraciones en texto en la primera; enteros y `purchaseTimeMillis` en texto en la segunda).

## Qué cubre cada archivo

| Archivo | Cubre |
|---|---|
| `apple.test.ts` | Verificador JWS (firmas manipuladas, cadenas, algoritmos), raíz real de Apple, TEST y consumibles ignorados |
| `app.test.ts` | Flujo de Apple de punta a punta: compra, caducidad sin aviso, duplicados, avisos fuera de orden, gracia, cancelación, cambio de plan, TEST, solicitudes de reembolso antiguas, rechazos |
| `admin.test.ts` | Alta solo por API, token de operador, aislamiento entre apps, `pk_` sin permisos de gestión, validación, rotación de claves, ETag, exportación sin secretos |
| `google.test.ts` | Confirmación de compras, gracia, retención, cancelación, anulaciones (cuándo revocan y cuándo no), cambio de plan, reintentos ante 5xx, 404/410, autenticación del push, cifrado de credenciales, importación, revisión periódica (renovación perdida, lista de anulaciones paginada, rotación con presupuesto) y **pagos únicos** (acceso vitalicio, confirmación una vez, pendientes sin acceso, reembolso, token desconocido, revisión sin llamar a `subscriptionsv2`) |
| `reconcile.test.ts` | Revisión con Apple: recuperación del historial, paginación en los dos entornos, ventana y solape, errores que conservan el cursor, un fallo en producción que no frena sandbox, presupuesto, elementos no válidos, credenciales; importación (suscripciones y vitalicias); **consulta de estado** (renovación y reembolso perdidos, 404 que rota, aviso tardío que sigue aplicándose, un fallo que no frena el cursor) |
| `webhooks.test.ts` | Tabla de transiciones, `merge` frente al upsert real, envío firmado una sola vez, reintentos y reenvío, validación de URL, cobros fallidos con y sin webhook, recuperado / perdido e importes, barrido de caducidades, margen de renovación, lecturas del panel acotadas a la app, serie diaria de cobros que cuadra con los totales |
| `metrics.test.ts` | Periodos estándar, periodo y fase en Apple y Google, MRR, historial sin webhook, foto diaria, `at_risk` y `no_user`, filtro `days` de eventos |
| `node.test.ts` | Servidor Node real en un puerto libre: autenticación, límite de cuerpo, panel con CSP y nada fuera de su carpeta |

## Comprobaciones manuales (no automatizadas)

- **Panel en Chrome** (11/12/2026), contra la demo y el entorno local con datos reales:
  - las 8 pantallas, varias apps y la vista "Todas las apps";
  - ninguna violación de CSP, con una prueba positiva que sí la provoca;
  - un ID hostil (`<img src=x onerror=…>`) se muestra como texto.
- **Docker:** la imagen arranca, sirve el panel, las fuentes y las gráficas, y los datos persisten al reiniciar.
- **Apple real:** importación de una suscripción de producción de una app real del autor, idéntica a RevenueCat; revisión periódica sin errores.
- **Pendiente con cuentas reales:** Google Play (necesita un servidor público para Pub/Sub, o el purchase token de una compra).

## Reglas al escribir pruebas

- Las fechas firmadas van de ahora hacia delante: los certificados de prueba solo valen desde que se generan.
- Los imports llevan `.ts` y los tipos se importan con `import type` (se ejecuta TypeScript sin compilar).
- Una migración nueva obliga a actualizar la lista esperada en `admin.test.ts` y `node.test.ts`.
- Si se añade una columna de control a `subscriptions` (como `checked_at`), hay que excluirla de la prueba que compara `merge()` con la fila guardada.
