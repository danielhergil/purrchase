# Hoja de ruta

*[English (resumen)](roadmap.md) · Español, con más detalle*

Es la del informe `reports/Alternativa RevenueCat infraestructura y roadmap.md`, con un cambio: se usa D1/SQLite en lugar de Postgres (ver [decisiones](decisiones.md)). Por eso en las fases 1-3 desaparecen Hyperdrive y Neon.

## Fase 0: validación y pruebas técnicas
- [x] Investigación de mercado, infraestructura y marca
- [x] Prueba técnica de la verificación de Apple en Workers
- [x] Prueba técnica de la ingesta idempotente en D1 (sustituye a la de Hyperdrive)
- [x] Diseño de todas las pantallas
- [x] Mascota
- [ ] Entrevistas con desarrolladores que han dejado RevenueCat
- [x] Licencia: AGPL-3.0 el servidor, Apache-2.0 el SDK (14/12/2026)
- [x] Decidir CLA o DCO, y la licencia de las mascotas (MuAPI): DCO, y los términos de MuAPI permiten usarlas (14/12/2026, ver hito B)
- [ ] Revisar la marca "Purrchase" con un abogado (no se encontró ningún producto de software con ese nombre el 14/12/2026; `purrchase.com` y `purrchase.co` están registrados; npm, GitHub, `.io`, `.dev` y `.app` libres)

## Camino a que un desconocido pueda usarlo (propuesto el 14/12/2026)

Hoy el producto funciona de punta a punta con compras reales de sandbox, pero un desconocido se atasca en cuatro sitios: no puede instalar los SDK, no puede crear una cuenta en la nube, no se ha probado autoalojar desde cero y el repositorio es privado. Orden propuesto; cada hito dice quién hace qué y cómo se sabe que terminó.

### Hito A: autoalojado desde cero (no depende de ninguna decisión)
- [x] Guía [empezar.md](empezar.md): de nada a "mi primera compra de sandbox" en un solo recorrido, con las dos tiendas, sin contexto previo (escrita el 14/12/2026).
- [x] Un arranque sin fricción: `scripts/init.mjs` genera `.env` con los secretos, `scripts/new-app.mjs` crea la app y `docker-compose.yml` lo levanta. Recorrido el 14/12/2026 en un clon limpio con Node: servidor, panel, app y comprobación bien; `docker compose` sin probar (Docker Desktop está instalado pero apagado).
- [ ] **Prueba fría:** un agente sin contexto (sesión nueva, solo el repositorio y esa guía) llega a la compra de sandbox. Todo lo que tenga que preguntar o adivinar se arregla en la guía o en el código.
- **Terminado cuando:** la prueba fría llega al final sin intervención, salvo los pasos que solo hace una persona (Apple, Google, compra).

### Hito B: abrir el repositorio (decisiones tuyas)
- [x] Licencia de las mascotas: el autor confirma que los términos de MuAPI permiten usarlas (14/12/2026). DCO decidido, ver `CONTRIBUTING.md`.
- [x] Reescribir la historia a un único commit (quita el id de D1 y el bundle id de lo ya subido) y repasar que no queda nada personal. Hecho: el repositorio se abrió el 15/12/2026 con un único commit inicial.
- [x] `README.md` raíz en inglés y `README.es.md`, con capturas del panel de la demo (14/12/2026).
- [x] `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` y plantillas de incidencias y de PR (14/12/2026; DCO elegido como sign-off).
- [ ] **Traducciones** (requisito: como mínimo inglés; la portada y la documentación tienen que ser completas, cuidadas y con gancho):
  - [x] En inglés: README, empezar, conectar iOS y Android, guía para agentes y `llms.txt` (`docs/en/`).
  - [x] En inglés: arquitectura, API, modelo de datos, Apple, Google, webhooks, seguridad, migrar desde RevenueCat y limitaciones (`docs/en/`, 14/12/2026).
  - [ ] En inglés: hoja de ruta, guía del Mac, panel (arquitectura y pantallas), servidor (estado y acceso, eventos y métricas, ejecución), SDK y notas de diseño. Lo interno puede quedarse en español.
  - [x] **Panel en varios idiomas**: inglés y español, el idioma sale del navegador (14/12/2026).
  - [x] Mantener las dos versiones a la par: `scripts/check-docs-sync.mjs` avisa en cada PR si una guía cambia sin su traducción (solo aviso; 14/12/2026).
  - [ ] Más idiomas, cuando haya comunidad que los pida.
- [ ] Revisión de la marca (búsqueda en TMview y EUIPO; ya no se exige abogado).
- **Terminado cuando:** el repositorio es público y `git clone` más la guía del hito A funciona desde fuera.

### Hito C: instalar los SDK sin trucos
- [x] **iOS:** release en GitHub con el XCFramework y su checksum (hoy `scripts/release-ios.sh`), y comprobarlo desde un proyecto nuevo por URL. Publicada la `0.1.0` el 15/12/2026; un proyecto vacío la añadió por URL y compiló para simulador y para iPhone. Desde el mismo día el paquete vive en su propio repositorio, [purrchase-ios](https://github.com/danielhergil/purrchase-ios), con licencia Apache-2.0 en la raíz, y está en [Swift Package Index](https://swiftpackageindex.com/danielhergil/purrchase-ios) (compatible con Swift 6.1 a 6.4, iOS) ([publicar-ios](sdk/publicar-ios.md)).
- [x] **Android:** publicado en Maven Central (0.1.0, 16/12/2026). Empaquetado y ensayo local listos (14/12/2026, ver [publicar-maven.md](sdk/publicar-maven.md)); faltan los pasos de una persona (cuenta, namespace, token, GPG) y publicar con el repositorio ya público. Es gratis, pero requiere cuentas y una clave de firma que crea una persona (Sonatype Central, verificación del grupo `io.github.<usuario>`, clave GPG).
- [ ] Compra real de Google Play con la fachada nueva de Android (hoy solo un emulador).
- [ ] CI en GitHub Actions: servidor y SDK en Linux, y SDK de iOS en macOS. Con el repositorio público los minutos de macOS son gratis. Hoy la CI solo comprueba el servidor (`npm run check`). Se puede escribir desde Windows; el trabajo de macOS se comprueba viéndolo pasar en el PR. Con él, publicar el SDK de iOS (`scripts/release-ios.sh`) y los artefactos de iOS de Maven (Kotlin/Native solo los compila en macOS) dejaría de necesitar un Mac.
- **Terminado cuando:** un proyecto vacío de iOS y otro de Android añaden el SDK solo con la dependencia y compilan.

### Hito D: la nube con registro (la parte que cuesta dinero)
**En espera (16/12/2026):** el proyecto sigue como autoalojado. Solo se construye esto si hay demanda: la incidencia fijada [#6](https://github.com/danielhergil/purrchase/issues/6) recoge votos y comentarios.

- [ ] Cuentas de usuario (correo con enlace mágico, o GitHub) y varias apps por cuenta; las claves se crean desde el panel, sin el `ADMIN_TOKEN`.
- [ ] Planes y límites por plan (precio fijo, ver [decisiones](decisiones.md)) y cobro con Stripe (solo comisión por transacción).
- [ ] Workers Paid (unos 5 USD al mes) cuando haya el primer cliente; Queues para repartir las reconciliaciones. **Preguntar antes de activarlo.**
- [ ] Dominio, página web, términos, privacidad y DPA (fase 2,5).
- **Terminado cuando:** una persona se registra, crea su app, integra el SDK y hace una compra de sandbox sin que el autor intervenga.

### Hito E: ampliar (cuando haya usuarios que lo pidan)
- Flutter y React Native, ofertas y paywalls, Stripe y compras web, Pub/Sub de Google, respuestas firmadas y límite de frecuencia sobre `pk_`.

Orden recomendado: **A, luego B y C en paralelo (C-iOS espera a B), y D al final.** A es lo único que se puede empezar ya sin decidir nada; B son decisiones tuyas; C-Android y D necesitan que una persona cree cuentas.

## Fase 1: MVP autoalojado
- [x] Endpoint de notificaciones V2 de Apple, con verificación, idempotencia y orden garantizado
- [x] Estados de suscripción: activa, gracia, reintento de cobro, cancelada, expirada, revocada
- [x] `GET /v1/customers/:id` con claves `pk_` y `sk_`
- [x] Arranque con Node para autoalojar: servidor HTTP, SQLite y migraciones automáticas
- [x] Docker: imagen de unos 233 MB, sin root, datos persistentes en un volumen y probada con reinicio
- [x] API de administración: apps (operador), productos, claves y rotación (sk_)
- [x] Google Play, suscripciones: RTDN por Pub/Sub, `subscriptionsv2`, confirmación de compras, anulaciones y cambios de plan
- [x] Google Play, pagos únicos (productos no consumibles: acceso vitalicio; reembolso lo retira)
- [ ] Google Play, suscripciones con complementos
- [x] Reconciliación con Apple: historial de notificaciones fallidas, cada hora y manual
- [x] Reconciliación de Google: compras anuladas y nueva consulta de suscripciones cerca de su expiración
- [x] Reconciliación de estado por suscripción en Apple (`Get All Subscription Statuses`)
- [x] Credenciales de las tiendas cifradas: JSON de Google y .p8 de Apple
- [x] ETag en la API de clientes
- [x] Exportación completa de datos y [guía para migrar desde RevenueCat](migrar-desde-revenuecat.md)
- [x] Importador de suscriptores existentes (`POST /v1/import`, con la API de estados de Apple y `subscriptionsv2` de Google)
- [ ] Tablero público de peticiones
- [ ] **SDK propio** (servidor hecho: compras, identidad anónima y traspaso, atributos; ver [api](api.md). Falta el contrato con pruebas de conformidad y los clientes, ver [sdk/arquitectura](sdk/arquitectura.md)) (decidido el 11/12/2026). Hoy solo descubrimos compras nuevas por los avisos de Apple y Google, o importándolas a mano: no hay nadie en la app que nos cuente una compra. RevenueCat sí lo tiene, y por eso no necesita la URL de avisos de Apple. Con SDK la app nos comunicaría cada compra (y el `appAccountToken` / `obfuscatedAccountId` que asocia compra y cliente), y los avisos de las tiendas pasarían a ser un refuerzo. Por decidir: plataformas (iOS, Android, Flutter, React Native), si el SDK solo envía la compra o también cachea los accesos, y su licencia. **Avance (14/12/2026):** contrato y conformidad hechos; núcleo Kotlin con puente Android (probado con compras reales) y puente iOS (probado en un iPhone con compras de sandbox: compra, renovación y restauración). iOS: paquete Swift con fachada `Purrchase` y Keychain, probado en un iPhone; falta publicarlo. Android: fachada `Purrchase` con la misma API que iOS (falta una compra real con ella en un móvil). Falta Keystore en Android y la integración en la app del autor; estado al día en [sdk/arquitectura](sdk/arquitectura.md).
- **Para darla por terminada:** un proyecto piloto procesa compras reales, y en 30 días de reconciliación no se pierde ningún evento.

## Fase 2: recuperación de cobros y pagos web
- [x] Webhooks salientes firmados, con reintentos, registro de envíos y reenvío. Ver [webhooks](webhooks.md).
- [x] Recuperación de cobros fallidos, base: aviso `billing_issue` con enlace en la API de clientes, evento `BILLING_ISSUE` y métricas de recuperación.
- [x] Guardar precios y medir el dinero recuperado y perdido por moneda.
- [x] Margen opcional de renovación ante caídas de la tienda (desactivado por defecto: da acceso que nadie ha pagado).
- Stripe como checkout web y tabla de comisiones: aplazado, porque cuesta dinero y no es núcleo.
- Recuperación de cobros fallidos (dunning) para Stripe.
- Tabla de comisiones por tienda, región y fecha.
- Exportación para análisis.
- MCP de solo lectura.

## Fase 2,5: seguridad y cumplimiento
- Rotación de claves.
- Contrato de tratamiento de datos (DPA) y lista de subencargados.
- Datos alojados en la UE.
- Prueba de penetración.
- Dictamen legal sobre marca y activos de MuAPI.

## Fase 3: nube gestionada
- **Producto:**
  - El panel en React con shadcn, Tremor y TanStack Table. **Primera versión hecha** (entrar con `sk_`; resumen, clientes, eventos y webhooks, cobros fallidos, productos y ajustes). Gráficas interactivas hechas (MRR, actividad, renovaciones, riesgo, cohortes, mapa de la base, Ctrl+K, línea de vida del cliente). Varias apps en el mismo panel (una clave sk_ por app, cambio de app y vista "Todas las apps" con totales de producción) hecho. Faltan cuentas de usuario (un acceso con varias apps), modo oscuro, actualización en directo y las pantallas lúdicas.
  - Planes de precio fijo.
  - Alertas.
  - SDKs de Flutter y React Native (el SDK propio base está en la fase 1).
- **Infraestructura:** Workers Paid, Cloudflare Queues y cron.

## Fase 4: empresa
- Amazon.
- Paddle como merchant of record.
- SSO, SCIM y auditoría en `ee/`.
- Análisis de bajas.
