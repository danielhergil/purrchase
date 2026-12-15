// Bootstrap through the API only (no manual SQL), plus the auth and tenant-isolation invariants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, notification } from "./helpers.ts";

const ADMIN = "admin-token-for-tests-0123456789abcdef";

function setup(adminToken = ADMIN) {
  const raw = openDb(":memory:");
  assert.deepEqual(migrate(raw), ["0001_init.sql", "0002_google.sql", "0003_reconcile.sql", "0004_replaced.sql", "0005_webhooks.sql", "0006_prices.sql", "0007_renewal_margin.sql", "0008_lifecycle.sql", "0009_checked_at.sql", "0010_identity.sql", "0011_attributes.sql", "0012_sdk_purchase.sql"]);
  assert.deepEqual(migrate(raw), []); // second run is a no-op
  const app = createApp({ db: sqliteDb(raw), apple: anchor, adminToken });
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await app.request(path, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const newApp = async (bundle = "com.example.app") => (await call("POST", "/v1/admin/apps", ADMIN, { name: "Demo", apple_bundle_id: bundle })).body;
  return { call, newApp, raw, app };
}

test("bootstrap: admin creates app, sk_ maps product, notification arrives, pk_ sees pro", async () => {
  const { call, newApp, raw } = setup();
  const { app, keys } = await newApp();
  assert.match(keys.public, /^pk_[\w-]{32}$/);
  assert.match(keys.secret, /^sk_[\w-]{32}$/);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE hash LIKE 'pk_%' OR hash LIKE 'sk_%'").get()!.n, 0); // only hashes stored

  assert.equal((await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["pro"] })).status, 200);
  assert.equal((await call("POST", `/v1/apple/${app.id}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1 }) })).status, 200);

  const c = await call("GET", "/v1/customers/user-1", keys.public);
  assert.equal(c.body.entitlements.pro.active, true);

  // Remapping takes effect on the next read.
  await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["premium"] });
  const c2 = await call("GET", "/v1/customers/user-1", keys.public);
  assert.deepEqual(Object.keys(c2.body.entitlements), ["premium"]);
  assert.deepEqual((await call("GET", "/v1/app", keys.secret)).body.products, [{ store: "app_store", product_id: "pro_monthly", entitlement: "premium" }]);
});

test("admin routes: off without a strong token, 401 with a wrong one", async () => {
  assert.equal((await setup("").call("POST", "/v1/admin/apps", ADMIN, { name: "x" })).status, 404);
  assert.equal((await setup("short").call("POST", "/v1/admin/apps", "short", { name: "x" })).status, 404);
  const { call } = setup();
  assert.equal((await call("POST", "/v1/admin/apps", "wrong", { name: "x" })).status, 401);
  assert.equal((await call("GET", "/v1/admin/apps")).status, 401);
  assert.equal((await call("POST", "/v1/admin/apps", ADMIN, "{not json")).status, 400);
  assert.equal((await call("POST", "/v1/admin/apps", ADMIN, { name: "x", apple_bundle_id: "bad id!" })).status, 400);
});

test("pk_ cannot manage; one app's sk_ cannot see or touch another app", async () => {
  const { call, newApp } = setup();
  const a = await newApp("com.a.app");
  const b = await newApp("com.b.app");
  assert.equal((await call("PUT", "/v1/products/app_store/p", a.keys.public, { entitlements: ["pro"] })).status, 403);
  assert.equal((await call("POST", "/v1/keys", a.keys.public, { kind: "sk" })).status, 403);

  await call("PUT", "/v1/products/app_store/a_only", a.keys.secret, { entitlements: ["pro"] });
  await call("PUT", "/v1/products/app_store/b_only", b.keys.secret, { entitlements: ["pro"] });
  assert.deepEqual((await call("GET", "/v1/app", b.keys.secret)).body.products.map((p: any) => p.product_id), ["b_only"]);
  assert.equal((await call("DELETE", "/v1/keys", b.keys.secret, { key: a.keys.public })).status, 404); // other app's key
  assert.equal((await call("GET", "/v1/customers/x", a.keys.public)).status, 200); // still alive
});

test("input validation and key rotation", async () => {
  const { call, newApp } = setup();
  const { keys } = await newApp();
  const put = (path: string, body: unknown) => call("PUT", path, keys.secret, body);
  assert.equal((await put("/v1/products/stripe/p", { entitlements: ["pro"] })).status, 400); // store not supported yet
  assert.equal((await put("/v1/products/app_store/p", { entitlements: ["has space"] })).status, 400);
  assert.equal((await put("/v1/products/app_store/p", { entitlements: "pro" })).status, 400);
  assert.equal((await put("/v1/products/app_store/p", "{oops")).status, 400);
  assert.equal((await call("PATCH", "/v1/app", keys.secret, { apple_bundle_id: "com.new.app" })).body.apple_bundle_id, "com.new.app");

  const fresh = (await call("POST", "/v1/keys", keys.secret, { kind: "sk" })).body.key;
  assert.equal((await call("DELETE", "/v1/keys", keys.secret, { key: keys.secret })).status, 400); // can't delete itself
  assert.equal((await call("DELETE", "/v1/keys", fresh, { key: keys.secret })).status, 200);
  assert.equal((await call("GET", "/v1/app", keys.secret)).status, 401);
  assert.equal((await call("GET", "/v1/app", fresh)).status, 200);
});

test("customers ETag: 304 when unchanged, new body when state changes", async () => {
  const { call, newApp, app: server } = setup();
  const { app, keys } = await newApp();
  const rawGet = async (_: unknown, key: string, ifNoneMatch?: string) => {
    const r = await server.request("/v1/customers/user-1", { headers: { authorization: `Bearer ${key}`, ...(ifNoneMatch ? { "if-none-match": ifNoneMatch } : {}) } });
    return { status: r.status, etag: r.headers.get("etag") };
  };
  await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["pro"] });
  const first = await rawGet(call, keys.public);
  assert.ok(first.etag);
  assert.equal((await rawGet(call, keys.public, first.etag!)).status, 304);
  await call("POST", `/v1/apple/${app.id}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1 }) });
  assert.equal((await rawGet(call, keys.public, first.etag!)).status, 200);
});

test("export: paginated, scoped to the app, never exports secrets", async () => {
  const { call, newApp } = setup();
  const a = await newApp();
  const b = await newApp("com.b.app");
  for (const id of ["p1", "p2", "p3"]) await call("PUT", `/v1/products/app_store/${id}`, a.keys.secret, { entitlements: ["pro"] });
  await call("PUT", "/v1/products/app_store/other", b.keys.secret, { entitlements: ["pro"] });
  await call("POST", `/v1/apple/${a.app.id}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1 }) });

  const p1 = (await call("GET", "/v1/export/products?limit=2", a.keys.secret)).body;
  assert.deepEqual(p1.rows.map((r: any) => r.product_id), ["p1", "p2"]);
  const p2 = (await call("GET", `/v1/export/products?limit=2&cursor=${p1.next_cursor}`, a.keys.secret)).body;
  assert.deepEqual([p2.rows.map((r: any) => r.product_id), p2.next_cursor], [["p3"], null]);

  const ev = (await call("GET", "/v1/export/events", a.keys.secret)).body;
  assert.equal(ev.rows[0].payload.notificationType, "SUBSCRIBED");
  assert.equal((await call("GET", "/v1/export/subscriptions", a.keys.secret)).body.rows.length, 1);
  assert.equal((await call("GET", "/v1/export/api_keys", a.keys.secret)).status, 400);
  assert.equal((await call("GET", "/v1/export/store_credentials", a.keys.secret)).status, 400);
  assert.equal((await call("GET", "/v1/export/products", a.keys.public)).status, 403);
});
