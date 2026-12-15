# Seguridad

*[English version](../en/security.md)*

Resumen de cómo se protegen los datos y las credenciales, y qué límites conocidos quedan.

## Claves de API y aislamiento entre apps

- **Tipos:**
  - `pk_` (pública): va dentro de la app móvil. Solo puede leer un cliente (`GET /v1/customers/:id`).
  - `sk_` (secreta): para servidores y para el panel. Gestiona la app y lee todos sus datos.
- **Formato:** prefijo + 24 bytes aleatorios en base64url.
- **Almacenamiento:** solo el SHA-256 de la clave (`api_keys.hash`). Se muestra una sola vez al crearla.
- **Resolución (`keyAuth`):** la app sale **siempre** de la clave, nunca de la URL ni del cuerpo. Una `sk_` de una app no puede ver ni tocar otra (hay pruebas para eso). Clave desconocida → 401; `pk_` donde hace falta `sk_` → 403.
- **Rotación:** `POST /v1/keys` crea una nueva; `DELETE /v1/keys` borra otra. La clave que hace la petición no puede borrarse a sí misma, para no quedarse fuera.

## Token del operador (`ADMIN_TOKEN`)

- Sirve solo para `/v1/admin/*` (crear y listar apps). En la nube solo lo tenemos nosotros.
- Si no está configurado o tiene menos de 32 caracteres, las rutas de administración responden 404.
- Se compara por hash (SHA-256 de lo recibido contra SHA-256 del token), para no dar pistas por tiempo de respuesta.
- Nunca entra en el panel.

## Credenciales de las tiendas (`src/vault.ts`)

- **Cifrado:** AES-256-GCM con `crypto.subtle` (igual en Workers y en Node). IV aleatorio de 12 bytes en cada cifrado.
- **Clave:** `CREDENTIALS_KEY`, 32 bytes en base64url. Sin ella, las rutas de credenciales responden 503: nunca se guarda nada en claro. Si se pierde, hay que volver a subir las credenciales.
- **AAD = `app_id|store`:** un texto cifrado copiado a la fila de otra app no se descifra.
- **`key_version`:** prepara la rotación de la clave del operador.
- **Validación al subir:**
  - la clave .p8 tiene que importarse como ECDSA P-256;
  - la cuenta de servicio, como RSA.
  Así se rechazan al momento las credenciales mal copiadas.
- **Nunca salen:** `GET /v1/app` solo devuelve `label` y `updated_at`. La exportación excluye la tabla.

## Avisos entrantes

- **Apple:** la autenticidad la da la firma JWS (ver [Apple](apple.md#verificación-de-la-firma-verifyapplejws)). Además, el `bundleId` tiene que ser el de la app.
- **Google:** token aleatorio en la URL de push, comparado por hash, y `packageName` de la app. Un push falsificado solo puede provocar una consulta a Google, que es quien da el estado.
- **Duplicados:** clave única por aviso (`notificationUUID` / `messageId`).
- **Tamaño:** Node rechaza cuerpos de más de 1 MB (413); la cuenta de servicio, más de 16 KB.
- **Host:** Node construye la URL con una base fija y nunca se fía de la cabecera `Host`.

## Webhooks salientes (`src/webhooks.ts`)

- **Protección SSRF:** la URL tiene que ser `https`, sin usuario ni contraseña, y no puede apuntar a `localhost`, `*.local`, `*.internal`, `home.arpa`, IP privadas, de loopback, link-local, CGNAT ni multicast (IPv4 e IPv6, incluidas las IPv4 mapeadas). `WEBHOOK_ALLOW_INSECURE=1` lo relaja, solo para desarrollo autoalojado.
- **Firma:** HMAC-SHA256 sobre `"<t>.<cuerpo>"`. El timestamp permite al receptor rechazar repeticiones.
- **Secreto:** `whsec_` + 32 bytes, cifrado en el vault. Se muestra una vez; cada `PUT /v1/webhook` lo rota.
- **Envío:** sin seguir redirecciones, con 10 s de límite y sin leer la respuesta.

## Panel

- **Claves en el navegador:** solo en `sessionStorage` (se borran al cerrar la pestaña). Puede haber varias, una por app (ver [panel](../panel/arquitectura.md#varias-apps-en-el-mismo-panel)). Una clave revocada (401) se quita sola sin afectar a las demás.
- **CSP estricta** (`PANEL_HEADERS` en `src/node.ts` y `dist/_headers` para Cloudflare, generado por `vite.config.ts`):
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  más `X-Content-Type-Options: nosniff` y `Referrer-Policy: no-referrer`. Sin scripts ni estilos en línea; todo al mismo origen. Las fuentes (Nunito) van empaquetadas, sin CDN.
- **Texto hostil:** los `app_user_id` los controla el usuario final. Todo se pinta como texto (nunca `dangerouslySetInnerHTML`), y los segmentos de ruta se codifican con `encodeURIComponent`. Comprobado con un ID `<img src=x onerror=alert(1)>`.
- **Acciones peligrosas** (quitar un producto, revocar una clave, cambiar o quitar el webhook): piden una segunda confirmación en la propia página, sin `window.confirm`.
- **Ficheros:** Node solo sirve lo que hay dentro de `dashboard/dist/panel` (comprueba la ruta resuelta).

## Secretos del proyecto

- `.env` (clave de MuAPI), `.dev.vars` (`ADMIN_TOKEN`, `CREDENTIALS_KEY` de wrangler) y `data/` (bases de datos y claves locales) están en `.gitignore`.
- `test/fixtures/` (certificados y claves de prueba) se genera al ejecutar las pruebas y tampoco se sube.

## Límites conocidos

- **Pub/Sub:** se autentica con un token en la URL que no rota al resubir credenciales. La mejora es verificar el JWT OIDC que firma Google.
- **Clave de cifrado:** hay una sola, del operador. Claves por cliente y un KMS, en la fase 2,5.
- **DNS rebinding:** un nombre público que resuelva a una IP privada pasa la validación de webhooks.
- **Certificados de Apple:** sin comprobación OCSP.
- **Sin cuentas de usuario:** el panel se usa con claves `sk_` (ver [hoja de ruta](../hoja-de-ruta.md)).
