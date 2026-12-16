# Security policy

Purrchase handles store credentials and purchase data, so we take reports seriously.

## Reporting a vulnerability
**Please do not open a public issue.** Use GitHub's private reporting: the **Security** tab of this repository → **Report a vulnerability**.

Include what you found, how to reproduce it, and the version or commit. We aim to acknowledge within 5 days and to tell you the plan within 14.

## Scope
The server (`src/`), the dashboard (`dashboard/`) and the SDK (`sdk/`). Reports about a third-party service (Apple, Google, Cloudflare) belong to that vendor.

## Supported versions
Pre-release: only the latest `main` is supported.

## If you self-host
Keep `ADMIN_TOKEN` and `CREDENTIALS_KEY` secret and backed up, serve over HTTPS, and never ship an `sk_` key inside an app (apps use the public `pk_` key). Details: [docs/en/security.md](docs/en/security.md) ([español](docs/servidor/seguridad.md)).

---

## Español
**No abras una incidencia pública.** Usa el informe privado de GitHub: pestaña **Security** del repositorio → **Report a vulnerability**. Incluye qué has encontrado, cómo reproducirlo y la versión o el commit. Respondemos en unos 5 días y damos un plan en unos 14. Alcance: servidor, panel y SDK (los fallos de Apple, Google o Cloudflare son de cada proveedor). Solo se mantiene la última `main` (pre-lanzamiento). Si autoalojas: guarda `ADMIN_TOKEN` y `CREDENTIALS_KEY` en secreto y con copia, usa HTTPS y nunca metas una clave `sk_` en una app (las apps usan la `pk_`).
