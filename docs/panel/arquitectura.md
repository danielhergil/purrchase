# Panel: arquitectura

El panel es una aplicación web estática en `dashboard/`, con su propio `package.json`. Habla con la API del mismo servidor y del mismo origen (`/v1/...`), así que no necesita CORS ni un backend propio. Las pantallas una a una están en [pantallas](pantallas.md); el diseño visual, en [marca y diseño](../marca-y-diseno.md).

## Pila

| Pieza | Uso |
|---|---|
| React 19 + TypeScript | Interfaz |
| Vite 8 | Compilación (`base: /panel/`, salida `dist/panel`) y servidor de desarrollo con proxy de `/v1` a `wrangler dev` (127.0.0.1:8787) |
| Tailwind CSS v4 (`@tailwindcss/vite`) | Estilos; la paleta vive en `@theme` dentro de `src/index.css` |
| ECharts 6 (módulos sueltos) | Gráficas, cargadas bajo demanda |
| lucide-react | Iconos |
| @fontsource/nunito (600–900) | Tipografía, empaquetada (sin CDN, por la CSP) |

Todas con licencia MIT, Apache u OFL, compatibles con AGPL. TanStack Table se usó en la primera versión y se quitó en el rediseño: las tablas son HTML con orden y paginación propios.

```bash
npm run build:panel           # desde la raíz: instala y compila → dashboard/dist/panel
cd dashboard && npm run dev   # Vite con recarga (necesita wrangler dev en 8787)
npm run demo                  # desde la raíz: datos inventados en :8090
```

`vite.config.ts` genera además `dist/_headers` con la CSP para Cloudflare (los mismos valores que `PANEL_HEADERS` en `src/node.ts`).

## Archivos

| Archivo | Qué contiene |
|---|---|
| `src/main.tsx` | Arranque, pantalla de acceso (`Login`), barra superior (`TopBar` con entorno, campana de avisos y menú de apps), barra lateral, `AddApp` y enrutado de páginas |
| `src/api.ts` | Llamadas a la API, claves guardadas, cambio de app, formato de fechas y dinero |
| `src/nav.ts` | `BRAND`, enlaces opcionales, enrutado por hash (`useRoute`, `setQuery`), entorno (`envOf`) |
| `src/ui.tsx` | Componentes: `Button`, `ConfirmButton`, `Input`, `Select`, `Card`, `Kpi`, `Spark`, `Delta`, `Badge`, `Chip`, `Store`, `Notice`, `Err`, `PageHeader`, `Json`, gatos (`CatImg`, `Cat`, `Burst`), `useLoad`, `serious()` |
| `src/viz.ts` | Lógica de datos de las gráficas: filtros, MRR, estimación de activos, cohortes, renovaciones próximas, riesgo y gravedad, paleta (`STORE_COLOR`, `ACTIVITY`, `SEQ`, `INK`) y traducciones (`STATUS_ES`, `TYPE_ES`) |
| `src/chart.tsx` | Envoltorio de ECharts (`Chart`) |
| `src/echarts.ts` | Solo los módulos de ECharts que se usan |
| `src/palette.tsx` | Buscador Ctrl+K |
| `src/logos.tsx` | Logos de Apple y Google Play (simple-icons, CC0) |
| `src/pages/*.tsx` | Una pantalla por archivo: `Overview`, `Customers` (lista y ficha), `Events`, `Recovery`, `Products`, `Settings`, `AllApps` |
| `public/` | Logo, gatos (PNG), nubes (SVG) |

## Enrutado

- Navegación por hash: `#/clientes/<id>?store=…&env=…`. No necesita reescrituras en el servidor (ni en Node ni en Cloudflare).
- `parts()` separa la ruta y los parámetros, y decodifica cada segmento con cuidado (`decodeURIComponent` dentro de `try`).
- **Los filtros viven en la URL:** `setQuery(patch)` cambia los parámetros con `history.replaceState` (sin crear entradas de historial) y lanza el evento `querychange`. Así una vista filtrada se puede guardar o compartir.
- `useRoute()` vuelve a pintar con `hashchange` y `querychange`.
- **Entorno:** `env` en la URL; por defecto `Production`, porque sandbox inflaría las cifras. El selector de la barra superior solo está activo en Resumen y Clientes, que son las pantallas cuyos datos llevan entorno.

## Datos

- `useLoad(fn, deps)`: hook mínimo con `{data, error, loading}` y recarga. No hay librería de caché: cada pantalla pide lo que necesita al montarse.
- **Filtrado en el navegador:** Resumen y Clientes cargan la lista compacta `GET /v1/metrics/subscriptions` (hasta 5000 compras, con el estado ya calculado en el servidor) y filtran, agrupan y cruzan en memoria. Así los filtros cruzados son instantáneos y el navegador nunca recalcula el estado de una compra (la verdad sigue siendo `subscriptionView`). **Ojo:** `mrr()` de `viz.ts` repite la regla de `computeMetrics`; si cambia una, hay que cambiar la otra.
- **Errores:** cada tarjeta muestra el suyo (`Err`); una tarjeta que falla no deja la pantalla en blanco.

## Varias apps en el mismo panel

Cada app tiene su propia clave `sk_`, igual que en el servidor; no hay cuentas de usuario todavía. El panel guarda varias claves y llama con la de la app activa.

- **Almacenamiento** (`sessionStorage`, se borra al cerrar la pestaña):
  - `panel.keys`: `[{id, name, sk}]`.
  - `panel.active`: id de la app activa, o `"all"`.
  - Una pestaña antigua con `panel.sk` (una sola clave) se convierte sola al cargar.
- **Acceso:** la pantalla de entrada pide una clave y la comprueba con `GET /v1/app`. Las demás se añaden desde el menú → **Añadir app** (`#/anadir`).
- **Cambio de app:** el menú de arriba a la derecha lista las apps, **Todas las apps** (si hay más de una), Añadir, Quitar esta app del panel y Salir. Cambiar de app recarga la página para que todas las pantallas vuelvan a pedir sus datos.
- **"Todas las apps"** (`pages/AllApps.tsx`):
  - pide `GET /v1/metrics/overview` a cada app con su clave (`Promise.allSettled`: una app que falla muestra su error en su fila);
  - suma solo cifras de producción comparables (con acceso, en riesgo, pruebas) y el MRR por moneda, sin convertir divisas;
  - no muestra minigráficas ni comparaciones con hace 30 días, porque las fotos diarias de cada app pueden ser de días distintos.
  El resto de pantallas son por app: en "Todas" muestran un selector (`PickApp`). El buscador Ctrl+K solo navega entre pantallas, y la campana reúne los avisos de todas las apps con su nombre.
- **Clave revocada:** si una llamada devuelve 401, se quita solo esa app. Si era la vista activa, el panel vuelve a la primera app; si no quedan, a la pantalla de acceso.
- **Pendiente:** cuentas de usuario (un acceso que posee varias apps), previstas para la nube gestionada.

## Gráficas

- `Chart` carga ECharts con un `import()` dinámico: la pantalla de acceso y Ajustes no lo descargan (va en un archivo aparte, unos 220 KB comprimidos).
- Dibuja en canvas, **también los tooltips** (`renderMode: "richText"`): no se genera HTML a partir de datos, así que no hay nada que la CSP tenga que permitir.
- Redimensiona con `ResizeObserver` y respeta `prefers-reduced-motion`.
- `onClick` lleva a filtros o listas (por ejemplo, pulsar un segmento del mapa de la base filtra por tienda y producto).
- **Paleta validada con la herramienta de accesibilidad de color (`dataviz`):**
  - Tiendas: App Store `#f07020`, Google Play `#d13a72`.
  - Actividad: altas `#f07020`, renovaciones `#3f8fd0`, cobros fallidos `#d9a300`, bajas `#d13a72`, caducidades `#7c5cd6`, reembolsos `#2e9e6e`, cambios de plan `#9b2d63`.
  - Los avisos de contraste se cubren con leyendas que llevan el total.

## Apariencia: tema, modo serio y gatos

Las tres preferencias están en Ajustes → Apariencia, se guardan en `localStorage` y, al cambiarlas, **recargan la página** (las gráficas y los gatos leen su valor una sola vez al cargar).

- **Tema** (`panel.theme`: `system` por defecto, `light`, `dark`):
  - `public/theme.js` es un script clásico y síncrono en `<head>` que pone la clase `dark` en `<html>` antes de pintar, así que no hay parpadeo. No puede ser un módulo ni importarse desde `main.tsx` (serían diferidos), y la CSP lo permite por ser del mismo origen. `src/theme.ts` lee y cambia la preferencia y recarga si el sistema cambia de tema estando en «Sistema».
  - Los colores son **variables CSS por papel** en `src/index.css` (`--color-surface`, `soft`, `inset`, `track`, `tint`, `violet-soft`/`-ink`, `rose-soft`/`-ink`, `amber-ink`, `code`, `scrim`, además de los de siempre). Los valores claros están en `@theme`; los oscuros, en `:root.dark`, que también fija `color-scheme: dark` (selectores, entradas y barras nativas). No se usan variantes `dark:` en los componentes: todo cambia por tokens, y por eso no hay hex fijos en `.tsx`.
  - Las gráficas leen `dark` al cargar (`viz.ts`: `STORE_COLOR`, `STORE_SHADES`, `SEQ`, `INK`, `ACTIVITY`). En oscuro, las series se validaron con `validate_palette.js --mode dark` contra la superficie `#1e1d29` (el amarillo baja a `#c99400` por la banda de luminosidad) y el mapa de calor parte de la superficie hacia el naranja. Los huecos entre segmentos usan `INK.surface`, no blanco.
  - Contraste del texto comprobado con WCAG: entre 5,9 y 14 sobre sus fondos.
  - La nube (`.cloud`) se atenúa con un filtro CSS; los gatos (`.cat`) llevan un halo claro muy fino.
- **Modo serio** (`panel.serious`): `serious()` quita los gatos y la decoración.
- **Gatos** (`panel.cat`: `random` por defecto, o `naranja`, `maine`, `calico`, `ruso`):
  - El gato **naranja** es la mascota y la marca: `CatImg brand` lo fuerza en el acceso y en el lateral.
  - En el resto de sitios (la cabecera con el gato asomado, estados vacíos, Ajustes, Eventos, Productos) sale un «invitado»: con `random`, uno por pantalla, sorteado de nuevo al cambiar la ruta (los filtros de la URL no cuentan) y guardado en memoria para que repintar no lo cambie. Pesos: naranja 40 %, cada amigo 20 %.
  - Los amigos viven en `public/gatos/<id>/<pose>.png`. No tienen la pose `cafe`: se usa `celebrando`. Cada uno tiene también `asomado.png` para la cabecera, con su altura propia en `PEEK_H` (`ui.tsx`), porque sus cabezas ocupan más encuadre que la del naranja.
  - Los recortes salen de `brand/extract_friends.py` (y `extract_cats.py` para el naranja); los asomados, de `brand/cut_peek.py` sin semillas en el borde inferior, porque el cuerpo queda cortado allí y el pelo blanco se borraría. Dos reglas del recorte: el fondo solo se borra si es azulado (`b ≥ r`, así el pelo cálido nunca se borra) y las sombras de suelo cuentan como fondo.

## Marca

El nombre visible sale de una sola constante, `BRAND` en `src/nav.ts` ("Purrchase"). Hasta que se revise la marca no se publica nada con ese nombre; cambiarlo es tocar esa línea. Los enlaces de Seguridad, Soporte y Documentación (`LINKS`) están vacíos y ocultos hasta que existan.
