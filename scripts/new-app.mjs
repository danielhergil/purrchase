// Creates an app on a running server and prints its keys (shown only once).
//   node scripts/new-app.mjs "My app" [apple_bundle_id] [server_url]      reads ADMIN_TOKEN from .env
import { readFileSync } from "node:fs";

const [name, bundle, url = "http://localhost:8080"] = process.argv.slice(2);
if (!name) { console.error('Usage: node scripts/new-app.mjs "My app" [apple_bundle_id] [server_url]'); process.exit(1); }
const token = process.env.ADMIN_TOKEN ?? /^ADMIN_TOKEN=(.+)$/m.exec(readFileSync(".env", "utf8"))?.[1];
const res = await fetch(`${url}/v1/admin/apps`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ name, ...(bundle ? { apple_bundle_id: bundle } : {}) }),
});
const body = await res.json();
if (!res.ok) { console.error(res.status, body); process.exit(1); }
console.log(`app:  ${body.app.id}\npk_:  ${body.keys.public}   (goes inside your app)\nsk_:  ${body.keys.secret}   (secret: panel login and management; store it safely)`);
console.log("These keys are not shown again.");
