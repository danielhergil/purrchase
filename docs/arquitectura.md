# Arquitectura

*[English version](en/architecture.md)*

Visión general. El detalle de cada parte está en los documentos de `servidor/` y `panel/` enlazados abajo.

## Qué hace el sistema

```
          ┌──────────── App Store ────────────┐      ┌──────────── Google Play ───────────┐
          │ avisos V2 (JWS)   App Store Server│      │ RTDN por Pub/Sub   Play Developer  │
          │                   API (.p8)       │      │ (push)             API (cuenta serv.)│
          └──────┬───────────────▲────────────┘      └──────┬───────────────▲─────────────┘
                 │ push          │ revisión / importación    │ push          │ consulta en cada aviso,
                 ▼               │                           ▼               │ revisión, importación
        ┌───────────────────────────────────────────────────────────────────────────────┐
        │                         createApp (Hono, src/app.ts)                          │
        │  verificar → guardar aviso una vez → convertir → applySub → batch atómico     │
        │      (estado de la compra + eventos + historial + cobros fallidos)             │
        │  cron: revisión de tiendas · barrido de caducidades · foto diaria · webhooks  │
        └───────┬──────────────────────────┬──────────────────────────┬─────────────────┘
                │ D1 / SQLite              │ GET /v1/customers/:id     │ POST firmado (HMAC)
                ▼                          ▼  (pk_, desde la app)      ▼
          base de datos               app móvil del cliente      servidor del cliente
                ▲
                │ /v1/... con sk_ (mismo origen)
          panel /panel/ (React)
```

## Principios de diseño

1. **Un solo núcleo, dos entornos.** `createApp` no sabe si corre en Cloudflare Workers (D1) o en Node (SQLite). Mismo SQL, mismas migraciones y mismas pruebas.
2. **La tienda manda.** Nunca se inventa estado: Apple se verifica por firma; Google se vuelve a consultar en cada aviso.
3. **Cada aviso una sola vez y en orden.** Clave única por aviso y `signed_date` para que un dato antiguo nunca pise uno nuevo.
4. **Todo o nada.** El cambio de estado, sus eventos, el historial y los episodios de cobro se escriben en el mismo batch. Si falla, la tienda reintenta y se recalcula.
5. **El acceso se calcula al leer.** No hace falta un aviso de caducidad para quitar el acceso; un barrido anuncia después las caducidades silenciosas.
6. **Red de seguridad propia.** La revisión periódica recupera lo que las tiendas no entregaron, sin depender de que los avisos funcionen.
7. **Mínimas dependencias.** El servidor solo depende de `hono`; criptografía, SQLite y HTTP vienen de la plataforma.
8. **Multiinquilino por clave.** Cada petición se limita a la app de su clave.

## Componentes

| Archivo | Responsabilidad | Documento |
|---|---|---|
| `src/app.ts` | Rutas, aplicación de cambios, revisión periódica, cron, métricas | [API](api.md), [estado y acceso](servidor/estado-y-acceso.md) |
| `src/apple.ts` | Verificación JWS y conversión de avisos de Apple | [Apple](servidor/apple.md) |
| `src/apple-api.ts` | Cliente de la App Store Server API | [Apple](servidor/apple.md) |
| `src/google.ts` | Cliente OAuth de Google Play y conversiones | [Google Play](servidor/google.md) |
| `src/events.ts` | Transiciones, eventos, historial, cobros fallidos | [eventos y métricas](servidor/eventos-y-metricas.md) |
| `src/webhooks.ts` | Validación de URL, firma HMAC, calendario de reintentos | [webhooks](webhooks.md), [seguridad](servidor/seguridad.md) |
| `src/vault.ts` | Cifrado AES-256-GCM de credenciales | [seguridad](servidor/seguridad.md) |
| `src/db.ts` | Interfaz `Db` (subconjunto de D1) y adaptador de SQLite | [ejecución](servidor/ejecucion.md) |
| `src/node.ts` | Servidor Node, migraciones, panel estático | [ejecución](servidor/ejecucion.md) |
| `src/worker.ts` | Entrada de Cloudflare Workers y cron | [ejecución](servidor/ejecucion.md) |
| `migrations/*.sql` | Esquema | [modelo de datos](servidor/modelo-de-datos.md) |
| `dashboard/` | Panel web | [panel](panel/arquitectura.md), [pantallas](panel/pantallas.md) |
| `scripts/demo.ts` | Base de datos de demostración con 10 meses inventados | [desarrollo](desarrollo.md) |

## Ciclo de vida de un cambio

1. **Entrada:** aviso push, revisión periódica o importación.
2. **Verificación:** firma (Apple) o token y paquete (Google).
3. **Registro del aviso:** `events`, sin duplicados.
4. **Conversión** a una fila `SubscriptionRow` (`appleToSubscription`, `googleToSubscription`, `googleProductToRow`).
5. **`applySub`:** lee la fila anterior, calcula la nueva (`merge`) y los eventos (`transitions`).
6. **Batch atómico:**
   - upsert de `subscriptions`;
   - `webhook_events`, si hay webhook;
   - `subscription_events`;
   - `billing_issues`;
   - `events.processed = 1`.
7. **Respuesta a la tienda.** Después, en segundo plano, se envían los webhooks.
8. **Lectura:** `GET /v1/customers/:id` calcula el acceso en ese momento (`subscriptionView`).

## Estado del proyecto

- **Fase 1 (servidor):** Apple y Google Play (suscripciones y pagos únicos), revisión periódica de las dos tiendas (Apple también estado por suscripción), importación, credenciales cifradas, Node y Docker.
- **Fase 2:** webhooks firmados, recuperación de cobros fallidos con importes, margen de renovación.
- **Panel:** 8 pantallas con gráficas interactivas, varias apps y vista "Todas las apps".
- **Sin hacer:** despliegue en Cloudflare, Stripe, SDKs, cuentas de usuario. Ver [hoja de ruta](hoja-de-ruta.md) y [limitaciones](limitaciones.md).
