# Guía para Claude Code en este repositorio

- Responde y documenta **en español**.
- Alternativa open source a RevenueCat: servidor (`src/`), panel (`dashboard/`), SDK Kotlin Multiplatform (`sdk/`), documentación (`docs/`, índice en `docs/README.md`).
- **Si vas a trabajar en iOS o estás en un Mac, lee entera `docs/ios-mac/README.md`**: es la guía paso a paso (qué hace una persona, qué haces tú, cómo comprobarlo).
- Reglas fijas (detalle en esa guía, sección 3): no imprimas ni commitees secretos (`sk_`, .p8, `ADMIN_TOKEN`); no leas el .p8; pregunta antes de gastar dinero, de desplegar o de hacer push; commits locales con rutas explícitas, nunca `git add .`/`git add docs`; nunca commitear `docs/codex/`; no nombres la app real del autor ni su subdominio de workers.dev en documentación.
- El SDK de iOS se publica en el repositorio aparte `danielhergil/purrchase-ios`, un espejo que genera `scripts/release-ios.sh` desde `sdk/ios`: los cambios se hacen aquí, nunca allí. Procedimiento y Swift Package Index: `docs/sdk/publicar-ios.md`.
- Comprobar el servidor: `npm install && npm run check` (Node 22 o posterior; tipos, 115 pruebas, tipos del panel). SDK: `cd sdk && ./gradlew :purrchase-core:jvmTest` (necesita Node para el servidor de pruebas).
