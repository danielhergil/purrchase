# Publicar el SDK de Android/JVM en Maven Central

Coordenadas: `io.github.danielhergil:purrchase-core:0.1.0` (más `-android`, `-jvm`, `-iosarm64` y `-iossimulatorarm64`, que Gradle resuelve solo). La configuración está en `sdk/core/build.gradle.kts` (plugin `com.vanniktech.maven.publish`, que genera los jar de fuentes y javadoc que Central exige).

Ensayo sin claves, ya comprobado el 14/12/2026 en Windows: `cd sdk && ./gradlew :purrchase-core:publishToMavenLocal` produce los 5 artefactos con `.pom`, `-sources.jar` y `-javadoc.jar`, y `:sample:assembleDebug -PsubsFromMaven` compila contra ellos.

## Lo que tiene que hacer una persona (una sola vez)

1. **Cuenta en el [Central Portal](https://central.sonatype.com)** (gratis), iniciando sesión con GitHub.
2. **Verificar el namespace `io.github.danielhergil`:** el portal da una clave de verificación; se crea un repositorio público temporal en GitHub con ese nombre, se pulsa *Verify* y luego se borra. No hace falta que este repositorio sea público todavía.
3. **Token de usuario:** Portal → *Account* → *Generate User Token*. Da un usuario y una contraseña propios de Maven Central.
4. **Clave GPG** para firmar (`gpg --full-generate-key`, y publicar la clave pública con `gpg --keyserver keys.openpgp.org --send-keys <ID>`). Exportarla para Gradle: `gpg --export-secret-keys --armor <ID>`.
5. **Guardar todo fuera del repositorio**, en `~/.gradle/gradle.properties`:
   ```
   mavenCentralUsername=<usuario del token>
   mavenCentralPassword=<contraseña del token>
   signingInMemoryKey=<clave privada armada, en una sola línea con \n>
   signingInMemoryKeyPassword=<contraseña de la clave>
   ```
   Nunca en el repositorio ni en el chat.

Comprobado el 14/12/2026: con estas propiedades, `publishToMavenLocal` genera los `.asc` y `gpg --verify` da "Good signature". Si Gradle no los lee, mira que `GRADLE_USER_HOME` no apunte a otra carpeta (`echo $GRADLE_USER_HOME`): hay que lanzarlo con `GRADLE_USER_HOME=<tu carpeta .gradle>` o quitar la variable.

## Publicar (cuando el repositorio sea público)

```bash
cd sdk
./gradlew :purrchase-core:publishToMavenCentral
```
Sube un despliegue firmado y lo deja pendiente: se revisa y se pulsa *Publish* en el portal (una versión publicada **no se puede borrar**). Aparece en `search.maven.org` en unos minutos.

## Pendiente de comprobar
- **Publicar desde Windows incluye los artefactos de Apple?** `publishToMavenLocal` sí los genera, pero conviene mirar el contenido del despliegue en el portal antes de pulsar *Publish*. Si faltan, se publica desde el Mac.
- Firmar de verdad: no se ha probado sin tu clave GPG.
- Probar la fachada de Android con una compra real de Google antes de la primera versión pública.
