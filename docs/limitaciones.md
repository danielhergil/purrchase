# Limitaciones conocidas y deuda técnica

*[English version](en/limitations.md)*

Simplificaciones hechas a propósito. En el código cada una lleva un comentario `ponytail:` que explica el techo y cómo mejorarla. Para listarlas: `grep -rn "ponytail:" src dashboard/src`.

## Funcionalidad

| Área | Limitación | Cuándo mejorarla |
|---|---|---|
| Apple | Un REFUND de un periodo antiguo revoca la compra entera y retrasa la caducidad. En la práctica los reembolsos afectan a la última transacción. | Si aparece: revocar solo si `tx.expiresDate` es igual o posterior a la guardada |
| Apple | Los consumibles no se registran. | Cuando el SDK necesite su historial (tabla de compras aparte) |
| Apple | Sin `appAccountToken`, la compra no se asocia a ningún cliente (salvo que la importación lo indique). | El SDK lo enviará al comprar |
| Google | Solo se lee la primera línea de cada compra: las suscripciones con complementos no se tratan bien. | Una fila por línea |
| Google | Pagos únicos: el consumo no se detecta; la cantidad se ignora; un reembolso parcial revoca la compra entera; sin precio. | Si alguien vende consumibles con acceso |
| Google | Los pagos únicos solo llegan si Play Console tiene activadas sus notificaciones; no hay otra forma de descubrirlos. `/v1/import` no los admite. | Importación con id de producto |
| Google | Si se perdieron todos los avisos de una compra antigua antes del cambio de plan, al consultarla después se insertaría sin la marca de sustituida. | Si pasa |
| Google | Importar desde RevenueCat necesita el purchase token, que RevenueCat no muestra (solo el número de pedido). | Importar por número de pedido |
| Webhooks | En Workers, los reintentos solo corren con el cron horario: los cortos se redondean a la hora siguiente. | Con colas (plan de pago) |
| Margen de renovación | `transitions()` no lo tiene en cuenta; la caducidad final la anuncia el barrido. | — |
| Panel | Sin cuentas de usuario: una clave `sk_` por app, guardada por pestaña. | Nube gestionada (fase 3) |
| Panel | La lista compacta de compras tiene un tope de 5000 filas (primero las que dan acceso). | Paginación o agregados en servidor |

## Rendimiento y escala

| Área | Limitación | Mejora |
|---|---|---|
| Cron | Todas las apps comparten una invocación (CPU, consultas a D1 y peticiones salientes). | Repartir cada app en un mensaje de Cloudflare Queues |
| Revisión de Apple | Un historial pendiente mayor de lo que cabe en una invocación nunca termina. | Guardar el token de paginación y una fecha fija de fin |
| Revisión de Google | Cada consulta es una petición saliente; en el plan gratuito el presupuesto tiene que ser pequeño. | Plan de pago |
| Barrido | Recorre `subscriptions` sin índice por fecha límite. | Índice cuando la tabla crezca |
| Métricas | `overview` lee todas las compras de la app en cada llamada. | Contadores o fotos más frecuentes |
| ETag | Ahorra ancho de banda, no la lectura de D1. | Caché por cliente |

## Seguridad

| Área | Limitación | Mejora |
|---|---|---|
| Pub/Sub | Token en la URL, que no rota. | Verificar el JWT OIDC de Google; opción de rotarlo |
| Vault | Una sola clave de operador. | Claves por cliente y KMS (fase 2,5) |
| Webhooks | DNS rebinding: un nombre público que resuelve a IP privada pasa. | Resolver y fijar la IP |
| Apple | Sin OCSP; los OID se buscan en el DER sin un análisis ASN.1 completo. | Si Apple revoca algún intermedio |

## Datos sin verificar del todo

- **Reintentos de Apple:** que duran varios días viene de memoria; por eso la ventana de solape es de 7 días.
- **URL web de Apple para gestionar suscripciones:** no está verificada; en la app, lo documentado es `showManageSubscriptions`.
- **Respuestas reales de Google** (`purchases.products`, RTDN de pagos únicos): están hechas según la documentación oficial, pero aún no se han probado con una compra real.

## Revisión de Apple

- Un solo cursor para producción y sandbox: si uno de los dos falla siempre (una app de pruebas nunca publicada da 401 en producción), el cursor no avanza y cada ejecución vuelve a leer la ventana completa del otro. Lo ya procesado cuesta una consulta por página. Mejora: un cursor por entorno.
- Por lo mismo, el check `reconcile` se queda en `recommended` en esas apps.

## SDK: `POST /v1/purchases`

- Sin límite de frecuencia por clave: con la clave pública, tokens de Google aleatorios (con formato válido) cuestan una consulta a Google cada uno. Se añadirá un límite cuando haga falta.
- Una compra se enlaza al primer cliente que la presenta. Si un usuario cambia de cuenta de la app, la compra no se transfiere sola; hay que decidir una regla de traspaso (RevenueCat lo permite al restaurar).
- Un enlace equivocado se corrige con `PUT /v1/subscriptions/:store/:id/owner` (`sk_`); no hay botón en el panel todavía.
- Sin credenciales de Apple en la app, el servidor se fía de la transacción firmada que envía el dispositivo, que puede ser antigua (por ejemplo, anterior a un reembolso de un pago único). Con credenciales pregunta a Apple, y si Apple no responde contesta 503 en vez de fiarse.
- Con la clave pública cualquiera puede crear filas de tokens y atributos para IDs inventados, sin límite de frecuencia por clave.
