# Fase 0: pruebas técnicas

Las dos pruebas que decidían si la nube podía ser Cloudflare pasaron el 10 de diciembre de 2026. El código está en `spikes/` como referencia.

Los recursos desplegados se borraron el mismo día: los workers `spike-jws` y `spike-d1` y la base de datos D1 `spike-d1`. Por eso `spikes/d1-ingest/wrangler.jsonc` apunta a un `database_id` que ya no existe.

## Verificación de Apple en Workers (`spikes/apple-jws/`)

¿Se puede verificar en Workers la cadena x5c con ES256 usando solo `node:crypto` (`nodejs_compat`), dentro del límite de CPU?

| Notificaciones por petición | CPU (Worker desplegado, Madrid) |
|---|---|
| 1 | 2–11 ms |
| 10 | 14–24 ms |
| 100 | 113 ms |

- Sale a unos **1,1 ms de CPU por notificación completa**, que incluye 3 JWS (exterior, transacción y renovación).
- Cabe en el límite de 10 ms del plan gratuito y sobra margen en el de pago.
- workerd no acepta un `KeyObject` dentro de `{key, dsaEncoding}`. Hay que pasarle la clave en PEM; así funciona tanto en Node como en workerd.

## Ingesta idempotente en D1 (`spikes/d1-ingest/`)

¿Guardar el evento y actualizar el estado en D1 sin duplicados, y cuánto cuesta?

| Eventos | Filas escritas por evento | Tiempo por evento (ms) | Duplicados reenviados | Filas escritas por duplicado |
|---|---|---|---|---|
| 1 | 7 | 106 | 1 | 0 |
| 20 | 6,9 | 59 | 20 | 0 |
| 100 | 5,6 | 64 | 100 | 0 |

- **Idempotencia:** se cumple, porque un evento repetido escribe 0 filas.
- **Coste:** cada evento nuevo escribe unas 6-7 filas, porque las escrituras en índices también se cobran.
  - Con el plan gratuito (100.000 filas al día) caben unos 15.000 eventos al día.
  - Con Workers Paid entran 50 millones de filas al mes, unos 7-8 millones de eventos. A partir de ahí, cada millón de eventos extra cuesta unos 6-7 USD.
  - La fase 1 ya ahorra escrituras: no hay tabla de entitlements y el acceso se calcula al leer.
- **Latencia:** unos 60 ms por evento, que son dos idas y vueltas a D1. Es aceptable, sobre todo si los eventos pasan por una cola.
