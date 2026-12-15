# Decisiones

Cada decisión lleva fecha, qué se eligió y por qué. Si una decisión cambia, se añade una entrada nueva; no se reescribe la antigua.

## Tomadas

### 2026-12-10: Cloudflare para el servicio alojado
- Desarrollo y demos en el plan gratuito de Workers.
- Se pasa a Workers Paid (5 USD al mes) cuando llegue el primer cliente real.
- Se descartó AWS Amplify: su capa gratuita pausa los recursos y solo aporta en colas y cron.
- **Por qué:** es barato al empezar y la prueba técnica confirmó que la verificación de Apple cabe en el límite de CPU (unos 1,1 ms por notificación).

### 2026-12-10: Base de datos D1 (SQLite), no Postgres
- El informe de infraestructura recomendaba Postgres (Neon con Hyperdrive). El equipo eligió la opción B: D1 en la nube y SQLite en el autoalojado.
- **Lo que se gana:**
  - Un solo dialecto SQL y un solo archivo de migraciones para los dos modos.
  - Sin un proveedor más ni su coste.
  - El autoalojado queda en un único archivo de base de datos.
- **Lo que se pierde:**
  - Límite de 10 GB por base de datos.
  - Se paga por fila escrita, y los índices también cuentan: unas 6-7 filas por evento en la prueba técnica.
  - Menos herramientas de análisis que en Postgres.
- **Para mitigarlo:** el acceso se calcula al leer en vez de guardarlo en una tabla aparte, lo que ahorra escrituras. Si una base se queda pequeña, se reparte en una base por cliente.

### 2026-12-10: Activos de marca generados con MuAPI
- Todos los activos de marca se generan con MuAPI.
- La clave de MuAPI está en `.env`, que está en `.gitignore` y nunca se sube al repo.
- Se guardarán en `brand/` los prompts y las versiones usadas.
- Pendiente: revisar los términos comerciales de MuAPI y hacer un retoque humano del logo.

### 2026-12-10: Mascota sacada de la ficha de personaje
- La mascota es el gato naranja de "Ficha de Mascota_ Gato Naranja.png", que se guarda en el repo como `brand/mascota/ficha-original.png`.
- Las poses, caras e iconos se recortaron con `brand/extract_cats.py`.

### 2026-12-10: Librerías del panel
- React con shadcn/ui y Tremor para gráficas y tarjetas de indicadores.
- TanStack Table para las tablas.
- ECharts solo para mapas de calor de cohortes y series grandes.
- **Por qué:** todas tienen licencia MIT o Apache, compatible con AGPL. Se evitan Highcharts, Handsontable y AG Grid Enterprise por su licencia.

### 2026-12-10: Fase 1 empieza por Apple
- Primero un camino completo con una sola tienda; después Google Play y Stripe.
- **Por qué:** el verificador de Apple ya estaba probado y la App Store es la tienda que más ingresos mueve.

### 2026-12-10: Nombres neutros en lo desplegado
- Todo lo que se despliega usa nombres sin marca, como `subs-api-dev` o los antiguos `spike-*`.
- Así seguirá hasta que se confirme la marca.

## Propuestas pendientes de confirmar

Salen de los informes y todavía no se han decidido.

- **Licencia (decidida el 14/12/2026):**
  - Servidor y panel (`src/`, `dashboard/`, `migrations/`) con AGPL-3.0 (`LICENSE`); SDKs (`sdk/`) con Apache-2.0 (`sdk/LICENSE`), por la concesión explícita de patentes y porque se enlazan dentro de apps ajenas.
  - Funciones de empresa en `ee/` con licencia comercial: no existe todavía, no se crea hasta que haya algo de pago.
  - Por decidir: CLA o DCO para contribuciones (sin CLA no se podrá relicenciar), y si las mascotas de `dashboard/public/` (generadas con MuAPI) llevan la misma licencia o "todos los derechos reservados".
- **Precios del servicio alojado:** tarifa plana (49 € y 199 € al mes), no un porcentaje de lo que factura el cliente.
- **Gamificación:**
  - Los gatos solo aparecen en las pantallas lúdicas; las de dinero van sin gato.
  - Habrá un "modo serio" para quitarlos.
  - Se premia la competencia técnica, nunca los ingresos.
