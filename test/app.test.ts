// End to end through HTTP, against in-memory node:sqlite with the real migration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, notification } from "./helpers.ts";

function setup() {
  const raw = openDb(":memory:");
  migrate(raw);
  const hash = (k: string) => createHash("sha256").update(k).digest("hex");
  raw.exec(`INSERT INTO apps (id, name, apple_bundle_id, created_at) VALUES ('app1', 'Demo', 'com.example.app', 0);
    INSERT INTO api_keys VALUES ('${hash("pk_test")}', 'app1', 'pk', 0);
    INSERT INTO products VALUES ('app1', 'app_store', 'pro_monthly', 'pro'), ('app1', 'app_store', 'pro_yearly', 'pro');`);
  let clock = Date.now();
  const app = createApp({ db: sqliteDb(raw), apple: anchor, now: () => clock });
  const post = (signedPayload: string, appId = "app1") =>
    app.request(`/v1/apple/${appId}/notifications`, { method: "POST", body: JSON.stringify({ signedPayload }) });
  const customer = async (id = "user-1", key = "pk_test") => {
    const r = await app.request(`/v1/customers/${id}`, { headers: { authorization: `Bearer ${key}` } });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { raw, post, customer, advance: (ms: number) => (clock += ms) };
}

test("purchase grants the entitlement; expiry without notification removes it", async () => {
  const s = setup();
  assert.equal((await s.post(notification("SUBSCRIBED", { status: 1 }))).status, 200);
  let c = await s.customer();
  assert.equal(c.body.entitlements.pro.active, true);
  assert.equal(c.body.subscriptions["1000"].status, "active");

  s.advance(31 * DAY); // Apple's EXPIRED never arrives
  c = await s.customer();
  assert.equal(c.body.entitlements.pro.active, false);
  assert.equal(c.body.subscriptions["1000"].status, "expired");
});

test("same notification twice is stored once", async () => {
  const s = setup();
  const n = notification("SUBSCRIBED", { status: 1 });
  await s.post(n);
  const r = await s.post(n);
  assert.deepEqual(await r.json(), { ok: true, duplicate: true });
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1);
});

test("an older notification arriving late does not roll state back", async () => {
  const s = setup();
  // Dates go forward from now: test certificates are only valid from the moment they were generated.
  const t = Date.now();
  await s.post(notification("REFUND", { status: 5, signedDate: t + 60_000, tx: { revocationDate: t } }));
  assert.equal((await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t }))).status, 200);
  assert.equal((await s.customer()).body.entitlements.pro.active, false);
});

test("grace period keeps access; cancelled keeps access until expiry", async () => {
  const s = setup();
  const t = Date.now();
  await s.post(notification("DID_FAIL_TO_RENEW", { status: 4, signedDate: t, tx: { expiresDate: t - DAY }, renewal: { gracePeriodExpiresDate: t + 5 * DAY } }));
  let c = await s.customer();
  assert.equal(c.body.subscriptions["1000"].status, "grace");
  assert.equal(c.body.entitlements.pro.active, true);

  await s.post(notification("DID_CHANGE_RENEWAL_STATUS", { status: 1, signedDate: t + 1, renewal: { autoRenewStatus: 0 } }));
  c = await s.customer();
  assert.equal(c.body.subscriptions["1000"].status, "cancelled");
  assert.equal(c.body.entitlements.pro.active, true);
});

test("an expired purchase does not hide an active one for the same entitlement", async () => {
  const s = setup();
  await s.post(notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: "A", productId: "pro_yearly", expiresDate: Date.now() + 300 * DAY } }));
  await s.post(notification("EXPIRED", { status: 2, tx: { originalTransactionId: "B", expiresDate: Date.now() - DAY } }));
  const e = (await s.customer()).body.entitlements.pro;
  assert.equal(e.active, true);
  assert.equal(e.product_id, "pro_yearly");
});

test("refund requests about an older period do not move expiry back", async () => {
  const s = setup();
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t }));
  for (const type of ["CONSUMPTION_REQUEST", "REFUND_DECLINED"]) {
    await s.post(notification(type, { status: 1, signedDate: t + 1, tx: { expiresDate: t - 20 * DAY } }));
  }
  assert.equal((await s.customer()).body.entitlements.pro.active, true);
});

test("TEST notification is acknowledged and stored as processed", async () => {
  const s = setup();
  const { jws } = await import("./helpers.ts");
  const r = await s.post(jws({ notificationType: "TEST", notificationUUID: "t-1", signedDate: Date.now(), data: { bundleId: "com.example.app", environment: "Sandbox" } }));
  assert.equal(r.status, 200);
  assert.equal((s.raw.prepare("SELECT processed FROM events WHERE id = 't-1'").get() as { processed: number }).processed, 1);
});

test("rejects bad signatures, other apps' notifications, unknown apps and bad keys", async () => {
  const s = setup();
  assert.equal((await s.post("a.b.c")).status, 400);
  assert.equal((await s.post(notification("SUBSCRIBED", { status: 1, bundleId: "com.other.app" }))).status, 400);
  assert.equal((await s.post(notification("SUBSCRIBED", { status: 1 }), "nope")).status, 404);
  assert.equal((await s.customer("user-1", "pk_wrong")).status, 401);
  assert.equal((await s.customer("user-1", "")).status, 401);
});
