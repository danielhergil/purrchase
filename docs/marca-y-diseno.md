# Marca y diseño

El análisis completo está en `reports/Marca y gamificación gatuna.md`.

## Mascota

Es un gato naranja dibujado con humor, de cuerpo entero. Sale de la ficha `brand/mascota/ficha-original.png`. Los recortes con fondo transparente se generan con:

```bash
python brand/extract_cats.py
```

| Tipo | Archivos en `brand/mascota/` |
|---|---|
| Cuerpo entero | `hero-sentado`, `durmiendo`, `saludando`, `programando`, `cafe` |
| Caras | `cara-feliz`, `cara-sorpresa`, `cara-gafas`, `cara-guino`, `cara-duda` |
| Vistas | `vista-frontal`, `vista-perfil`, `vista-guino`, `vista-espalda`, `vista-espalda-2` |
| Iconos de app | `icono-claro`, `icono-oscuro`, `icono-naranja` |

**Dónde aparece cada pose:**

| Pose | Dónde |
|---|---|
| `sentado` | Logo, cabecera de la documentación y landing |
| `durmiendo` | Estados vacíos y página 404 |
| `saludando` | Logros y bienvenida |
| `programando` | Documentación, CLI y guías |
| `cafe` | Tarjeta de "todo en orden" del resumen |

**Reglas:**
- Desde el diseño de pantallas de diciembre de 2026 (`docs/codex/designs`), el gato sale en todas: en el menú lateral, asomado en la cabecera y en algunos estados vacíos. En las pantallas de dinero (cobros fallidos) solo en el menú y la cabecera, nunca junto a una cifra.
- Hay un "modo serio" en Ajustes que los quita.
- **El gato naranja es la mascota y la marca** (acceso, lateral, icono). Tres amigos (Maine Coon atigrado, calicó y azul ruso, fichas en `brand/mascota/ficha-*.png`) aparecen como invitados: en la cabecera asomando sobre la nube, en estados vacíos y en tarjetas; en Ajustes se puede fijar uno. Es un experimento: si se ve que el naranja deja de leerse como marca, se quita dejando solo los sitios secundarios (basta usar `brand` en la cabecera).
- **Modo oscuro:** los gatos conservan su contorno oscuro con un halo claro de pegatina; los recortes llevan transparencia, sin sombra de suelo.

Los activos nuevos se generan con MuAPI (ver [decisiones](decisiones.md)).

- `asomado-maine`, `asomado-calico`, `asomado-ruso`: misma receta y modelo, a partir de la `cara-sorpresa` de cada amigo, 2 imágenes por gato a 0,03 $ (11/12/2026, 0,18 $ en total). Se usó la segunda de cada una. Peticiones y costes en `brand/generado/asomado-<gato>.json`.
- `asomado` (gato asomado con las patas, en la cabecera de cada pantalla): MuAPI `flux-kontext-pro-i2i` a partir de `cara-sorpresa`, 2 imágenes a 0,03 $ (11/12/2026). Petición y coste en `brand/generado/asomado.json`. Se genera con `node --env-file=.env brand/muapi_edit.mjs …` (la clave no se imprime) y se recorta con `brand/cut_peek.py`.

## Identidad visual
- **Tipografías:** Nunito (empaquetada con `@fontsource/nunito`, pesos 600–900) en todo el panel y JetBrains Mono en el código. Iconos de `lucide-react`; logos de las tiendas con los trazos de simple-icons (CC0) en `dashboard/src/logos.tsx`.
- **Colores** (muestreados de las imágenes de diseño; definidos en `dashboard/src/index.css`):

  | Uso | Color |
  |---|---|
  | Tinta | `#17182B` |
  | Naranja | `#F07020`; botones `#F07020` → `#E2621A` (texto blanco en negrita); como texto, `#C2500F` |
  | Melocotón (tarjetas suaves) | `#FDEBDF` / `#FBD9C3` |
  | Fondo | `#FCF8F7` |
  | Bordes | `#F0E6E2` |
  | Texto secundario | `#5D6075` |
  | Estados | bien `#2E9E46`, aviso `#B7700A`, mal `#D63A4A`, información `#4F5BD5` |

- **Gráficas:** App Store en naranja (`#F07020`) y Google Play en rosa (`#D13A72`), siempre las mismas. La actividad diaria usa siete colores fijos (`ACTIVITY` en `viz.ts`). Las dos paletas pasan el validador de daltonismo; los rosas y melocotones pálidos de las imágenes no lo pasaban y se oscurecieron sin cambiar el tono.
- **Nombre:** «Purrchase» (antes «Open Cats») está en una sola constante (`BRAND` en `dashboard/src/nav.ts`), pendiente de la comprobación de marca.

## Lienzo de pantallas (artifact privado)

https://claude.ai/artifact/WHDd1ovrwodCoYpWfMx4Mj

**Pantallas:**
- Marca
- Resumen
- Clientes
- Detalle de cliente
- Eventos y webhooks
- Productos
- Gráficas
- Recuperación de cobros
- Comisiones
- Bienvenida
- Ajustes
- Logros
- Paywall
- CLI

Resumen, Gráficas, Clientes y Eventos imitan el aspecto que tendrán con Tremor y TanStack Table: tarjetas de indicadores con minigráficas, áreas apiladas, barras de estado, filtros por categorías, ordenación, selección de filas y paginación. Seguiremos iterando el diseño.
