// Test-only launcher for the SDK's JVM tests: the real app on an in-memory DB, trusting the fixture Apple chain,
// plus GET /__mint/apple to sign a fake StoreKit transaction. Never import this from src/.
// Prints one JSON line {port, pk, sk}; exits when stdin closes.
import { createServer } from "node:http";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, jws } from "./helpers.ts";

const ADMIN = "admin-token-for-tests-0123456789abcdef";
const raw = openDb(":memory:");
migrate(raw);
// A fake Google: any token "fake-<account token>-…" is an active subscription (pro_monthly) of that account. Only for these tests.
const DAY_MS = DAY, PKG = "com.example.app";
const SA = { type: "service_account", client_email: "play@demo.iam.gserviceaccount.com", private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) };
const fakeGoogle = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "at-1", expires_in: 3600 });
  if (url.endsWith(":acknowledge")) return new Response("{}");
  const m = url.match(/subscriptionsv2\/tokens\/fake-([0-9a-f-]{36})-/);
  if (!m) return new Response("not found", { status: 404 });
  return Response.json({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", startTime: new Date(Date.now() - DAY_MS).toISOString(), acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    externalAccountIdentifiers: { obfuscatedExternalAccountId: m[1] }, testPurchase: {},
    lineItems: [{ productId: "pro_monthly", expiryTime: new Date(Date.now() + 30 * DAY_MS).toISOString(), autoRenewingPlan: { autoRenewEnabled: true } }] });
}) as typeof fetch;
const app = createApp({ db: sqliteDb(raw), apple: anchor, adminToken: ADMIN, credentialsKey: randomBytes(32).toString("base64url"), fetch: fakeGoogle });
const call = async (method: string, path: string, key: string, body?: unknown) =>
  (await app.request(path, { method, headers: { authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
const { keys } = await call("POST", "/v1/admin/apps", ADMIN, { name: "SDK tests", apple_bundle_id: "com.example.app" });
await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["pro"] });
await call("PATCH", "/v1/app", keys.secret, { google_package_name: PKG });
await call("PUT", "/v1/products/google_play/pro_monthly", keys.secret, { entitlements: ["pro"] });
await call("PUT", "/v1/credentials/google_play", keys.secret, SA);

const server = createServer(async (req, res) => {
  const url = new URL(req.url!, "http://localhost");
  if (url.pathname === "/__mint/apple") { // ?id=7001&token=<account_token>&product=pro_monthly
    const id = url.searchParams.get("id") ?? "7001", token = url.searchParams.get("token");
    res.end(jws({ originalTransactionId: id, transactionId: id, productId: url.searchParams.get("product") ?? "pro_monthly", type: "Auto-Renewable Subscription",
      bundleId: "com.example.app", environment: "Sandbox", signedDate: Date.now(), expiresDate: Date.now() + 20 * DAY, ...(token ? { appAccountToken: token } : {}) }));
    return;
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c);
  const hasBody = !["GET", "HEAD"].includes(req.method!);
  const r = await app.fetch(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body: hasBody ? Buffer.concat(chunks) : undefined }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
server.listen(0, "127.0.0.1", () => console.log(JSON.stringify({ port: (server.address() as { port: number }).port, pk: keys.public, sk: keys.secret })));
process.stdin.on("end", () => process.exit(0)).resume();
