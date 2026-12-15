// Outgoing webhooks (outbox, signing, retries, SSRF) and failed-charge recovery.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createApp, upsertSubscription } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { billingOutcome, merge, transitions, type Snap } from "../src/events.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, notification } from "./helpers.ts";

const HOOK = "https://hooks.example.com/subs";

async function setup({ webhook = true } = {}) {
  const raw = openDb(":memory:");
  migrate(raw);
  const hash = (k: string) => createHash("sha256").update(k).digest("hex");
  raw.exec(`INSERT INTO apps (id, name, apple_bundle_id, created_at) VALUES ('app1', 'Demo', 'com.example.app', 0);
    INSERT INTO api_keys VALUES ('${hash("pk_test")}', 'app1', 'pk', 0), ('${hash("sk_test")}', 'app1', 'sk', 0);
    INSERT INTO products VALUES ('app1', 'app_store', 'pro_monthly', 'pro');`);
  let clock = Date.now();
  let status = 200;
  const received: { headers: Headers; body: string; json: any }[] = [];
  const f = async (url: string, init: RequestInit) => {
    assert.equal(url, HOOK);
    assert.equal(init.redirect, "manual");
    received.push({ headers: new Headers(init.headers), body: String(init.body), json: JSON.parse(String(init.body)) });
    return new Response("receiver body is never read", { status });
  };
  const app = createApp({ db: sqliteDb(raw), apple: anchor, credentialsKey: randomBytes(32).toString("base64url"), fetch: f as typeof fetch, now: () => clock });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: { authorization: "Bearer sk_test" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const post = async (signedPayload: string) => {
    const r = await app.request("/v1/apple/app1/notifications", { method: "POST", body: JSON.stringify({ signedPayload }) });
    assert.equal(r.status, 200);
    await app.idle();
  };
  const secret = webhook ? (await call("PUT", "/v1/webhook", { url: HOOK })).body.secret : null;
  const types = () => received.map((r) => r.json.type);
  return { raw, app, call, post, secret, received, types, fail: (s: number) => (status = s), advance: (ms: number) => (clock += ms), now: () => clock };
}

const snap = (o: Partial<Snap> = {}): Snap => ({
  original_tx_id: "1", app_user_id: "u", product_id: "p", status: "active", expires_at: 1000 * DAY, grace_expires_at: null,
  auto_renew: 1, revoked_at: null, environment: "Sandbox", signed_date: 10, replaced_at: null, price_milli: 9990, currency: "EUR", ...o,
});

test("transitions table", () => {
  const now = 500 * DAY;
  const cases: [string, Snap | null, Snap, string[], boolean?][] = [
    ["first purchase", null, snap(), ["INITIAL_PURCHASE"]],
    ["first seen via plan change", null, snap(), ["PRODUCT_CHANGE"], true],
    ["renewal", snap(), snap({ expires_at: 1030 * DAY, signed_date: 11 }), ["RENEWAL"]],
    ["older notification: nothing", snap({ signed_date: 20 }), snap({ auto_renew: 0, signed_date: 19 }), []],
    ["cancel", snap(), snap({ auto_renew: 0, signed_date: 11 }), ["CANCELLATION"]],
    ["uncancel", snap({ auto_renew: 0 }), snap({ signed_date: 11 }), ["UNCANCELLATION"]],
    ["failed charge, grace", snap(), snap({ status: "grace", grace_expires_at: 1010 * DAY, signed_date: 11 }), ["BILLING_ISSUE"]],
    ["grace extension is not a renewal", snap({ status: "grace" }), snap({ status: "grace", expires_at: 1001 * DAY, signed_date: 11 }), []],
    ["recovered = renewal", snap({ status: "billing_retry" }), snap({ expires_at: 1030 * DAY, signed_date: 11 }), ["RENEWAL"]],
    ["refund", snap(), snap({ status: "revoked", revoked_at: 5, signed_date: 11 }), ["REFUND"]],
    ["refund reversed", snap({ revoked_at: 5 }), snap({ signed_date: 11 }), ["REFUND_REVERSED"]],
    ["upgrade", snap(), snap({ product_id: "q", expires_at: 1030 * DAY, signed_date: 11 }), ["PRODUCT_CHANGE"]],
    ["paused", snap(), snap({ status: "paused", expires_at: now - 1, signed_date: 11 }), ["SUBSCRIPTION_PAUSED", "EXPIRATION"]],
    ["expired early", snap(), snap({ status: "expired", expires_at: now - 1, signed_date: 11 }), ["EXPIRATION"]],
    ["already lapsed: sweep owns it", snap({ expires_at: now - 1 }), snap({ status: "expired", expires_at: now - 1, signed_date: 11 }), []],
  ];
  for (const [name, b, a, want, linked] of cases) assert.deepEqual(transitions(b, a, now, linked), want, name);

  const outcomes: [string, Snap, Snap, string | null][] = [
    ["charged again", snap({ status: "grace" }), snap({ expires_at: 1030 * DAY, signed_date: 11 }), "recovered"],
    ["cancelled during grace: no payment", snap({ status: "grace" }), snap({ auto_renew: 0, signed_date: 11 }), "lost"],
    ["expired", snap({ status: "billing_retry" }), snap({ status: "expired", signed_date: 11 }), "lost"],
    ["still in issue", snap({ status: "grace" }), snap({ status: "billing_retry", signed_date: 11 }), null],
  ];
  for (const [name, b, a, want] of outcomes) assert.equal(billingOutcome(b, a), want, name);
});

test("merge() predicts the stored row (Google revocation and user id survive a refetch)", async () => {
  const raw = openDb(":memory:");
  migrate(raw);
  raw.exec("INSERT INTO apps (id, name, created_at) VALUES ('a', 'A', 0)");
  const db = sqliteDb(raw);
  const before = snap({ revoked_at: 7, app_user_id: "u1" });
  await db.batch([upsertSubscription(db, "a", "google_play", before)]);
  const next = snap({ revoked_at: null, app_user_id: null, expires_at: 1030 * DAY, signed_date: 11, price_milli: null, currency: null }); // price kept
  await db.batch([upsertSubscription(db, "a", "google_play", next)]);
  const { app_id, store, checked_at, ...row } = raw.prepare("SELECT * FROM subscriptions").get() as any; // checked_at: reconcile bookkeeping
  assert.deepEqual(row, { ...merge(before, next, "google_play", false, 0) });

  // Start date (earliest), period (kept on the same product, reset on a plan change) and offer.
  for (const product of ["p", "q"]) {
    raw.exec("DELETE FROM subscriptions");
    const b = snap({ started_at: 5, period: "P1M", offer: "free_trial" });
    await db.batch([upsertSubscription(db, "a", "app_store", b)]);
    const n = snap({ product_id: product, started_at: 3, period: null, offer: "base", signed_date: 11 });
    await db.batch([upsertSubscription(db, "a", "app_store", n)]);
    const { app_id: _a, store: _s, checked_at: _c, ...stored } = raw.prepare("SELECT * FROM subscriptions").get() as any;
    assert.deepEqual(stored, { ...merge(b, n, "app_store", false, 0) }, product);
    assert.equal(stored.period, product === "p" ? "P1M" : null);
    assert.equal(stored.started_at, 3);
  }
});

test("purchase is delivered once, signed, after the store got its answer", async () => {
  const s = await setup();
  const payload = notification("SUBSCRIBED", { status: 1 });
  await s.post(payload);
  await s.post(payload); // Apple retry: duplicate, no second event
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE"]);
  const { headers, body, json } = s.received[0];
  assert.equal(headers.get("webhook-id"), json.id);
  assert.equal(json.app_user_id, "user-1");
  assert.equal(json.source, "push");
  const [, t, v1] = headers.get("webhook-signature")!.match(/^t=(\d+),v1=([0-9a-f]{64})$/)!;
  const want = createHmac("sha256", s.secret!).update(`${t}.${body}`).digest();
  assert.ok(timingSafeEqual(Buffer.from(v1, "hex"), want));
  assert.ok(Math.abs(Number(t) - s.now() / 1000) < 5);
  assert.equal((await s.call("GET", "/v1/webhook/events?status=delivered")).body.events.length, 1);
});

test("an older notification arriving late produces no event", async () => {
  const s = await setup();
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t + 60_000 }));
  await s.post(notification("DID_CHANGE_RENEWAL_STATUS", { status: 1, signedDate: t, renewal: { autoRenewStatus: 0 } }));
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE"]);
});

test("failing receiver: retries with backoff, then failed; redeliver works", async () => {
  const s = await setup();
  s.fail(500);
  await s.post(notification("SUBSCRIBED", { status: 1 }));
  let [ev] = (await s.call("GET", "/v1/webhook/events")).body.events;
  assert.deepEqual([ev.status, ev.attempts, ev.last_error], ["pending", 1, "HTTP 500"]);
  for (let i = 0; i < 10; i++) {
    s.advance(DAY);
    await s.app.deliverWebhooks();
  }
  [ev] = (await s.call("GET", "/v1/webhook/events")).body.events;
  assert.deepEqual([ev.status, ev.attempts], ["failed", 8]);
  s.fail(200);
  assert.equal((await s.call("POST", `/v1/webhook/events/${encodeURIComponent(ev.id)}/redeliver`)).body.sent, 1);
  assert.equal((await s.call("GET", "/v1/webhook/events?status=delivered")).body.events.length, 1);
});

test("webhook URL must be public https", async () => {
  const s = await setup({ webhook: false });
  for (const url of ["http://hooks.example.com", "https://localhost/x", "https://127.0.0.1/x", "https://0x7f.1/x", "https://10.1.2.3/",
    "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://user:pw@hooks.example.com/", "ftp://x.com", 42]) {
    assert.equal((await s.call("PUT", "/v1/webhook", { url })).status, 400, String(url));
  }
  assert.equal((await s.call("PUT", "/v1/webhook", { url: HOOK })).status, 200);
});

test("no webhook: nothing queued, but failed charges are still recorded; grace then recovery", async () => {
  const s = await setup({ webhook: false });
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { price: 9990, currency: "EUR" } }));
  await s.post(notification("DID_FAIL_TO_RENEW", { subtype: "GRACE_PERIOD", status: 4, signedDate: t + 1000,
    tx: { expiresDate: t + 500 }, renewal: { gracePeriodExpiresDate: t + 6 * DAY } }));
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM webhook_events").get() as any).n, 0);
  const c = (await s.call("GET", "/v1/customers/user-1")).body;
  assert.equal(c.entitlements.pro.active, true); // grace keeps access
  assert.deepEqual(c.subscriptions["1000"].billing_issue, { access_until: new Date(t + 6 * DAY).toISOString(), manage_url: "https://apps.apple.com/account/subscriptions" });
  assert.equal((await s.call("GET", "/v1/metrics/billing")).body.open, 1);

  await s.post(notification("DID_RENEW", { subtype: "BILLING_RECOVERY", status: 1, signedDate: t + 2000, tx: { price: 9990, currency: "EUR" } }));
  const sub = (await s.call("GET", "/v1/customers/user-1")).body.subscriptions["1000"];
  assert.deepEqual([sub.billing_issue, sub.price], [null, { amount: 9.99, currency: "EUR" }]);
  const { daily, previous, ...billing } = (await s.call("GET", "/v1/metrics/billing")).body;
  assert.deepEqual(billing, { days: 30, started: 1, recovered: 1, lost: 0, open: 0, recovery_rate: 1, amounts: { app_store: { EUR: { recovered: 9.99, lost: 0 } } } });
  // The daily series covers the same issues as the totals (days can differ: the recovery may fall after UTC midnight).
  const sum = (k: string) => daily.reduce((n: number, d: any) => n + d[k], 0);
  assert.deepEqual([sum("started"), sum("recovered"), sum("lost")], [billing.started, billing.recovered, billing.lost]);
  assert.equal(previous.started, 0);
});

test("billing retry that ends expired counts as lost", async () => {
  const s = await setup();
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { price: 4990, currency: "USD" } }));
  await s.post(notification("DID_FAIL_TO_RENEW", { status: 3, signedDate: t + 1000, tx: { expiresDate: t + 500 } }));
  await s.post(notification("EXPIRED", { subtype: "BILLING_RETRY", status: 2, signedDate: t + 2000, tx: { expiresDate: t + 500 } }));
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE", "BILLING_ISSUE"]);
  const m = (await s.call("GET", "/v1/metrics/billing")).body;
  assert.deepEqual([m.lost, m.recovery_rate, m.amounts], [1, 0, { app_store: { USD: { recovered: 0, lost: 4.99 } } }]); // price kept from the purchase
});

test("after a free trial, a lost charge is worth the renewal price, not 0", async () => {
  const s = await setup({ webhook: false });
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { price: 0, currency: "EUR", offerType: 1 }, renewal: { renewalPrice: 9990, currency: "EUR" } }));
  await s.post(notification("DID_FAIL_TO_RENEW", { status: 3, signedDate: t + 1000, tx: { price: 0, currency: "EUR", expiresDate: t + 500 }, renewal: { renewalPrice: 9990, currency: "EUR" } }));
  await s.post(notification("EXPIRED", { subtype: "BILLING_RETRY", status: 2, signedDate: t + 2000, tx: { price: 0, currency: "EUR", expiresDate: t + 500 }, renewal: { renewalPrice: 9990, currency: "EUR" } }));
  assert.deepEqual((await s.call("GET", "/v1/metrics/billing")).body.amounts, { app_store: { EUR: { recovered: 0, lost: 9.99 } } });
});

test("a lapse with no notification is announced once by the sweep", async () => {
  const s = await setup();
  await s.post(notification("SUBSCRIBED", { status: 1, tx: { expiresDate: Date.now() + 3_600_000 }, renewal: { autoRenewStatus: 0 } }));
  s.advance(2 * 3_600_000);
  await s.app.reconcileAll();
  await s.app.reconcileAll();
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE", "EXPIRATION"]);
  assert.equal(s.received[1].json.source, "sweep");
});

test("an early EXPIRED notification and the later sweep send one EXPIRATION", async () => {
  const s = await setup();
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t }));
  await s.post(notification("EXPIRED", { subtype: "VOLUNTARY", status: 2, signedDate: t + 2000, tx: { expiresDate: t + 1000 } }));
  s.advance(3_600_000);
  await s.app.reconcileAll();
  await s.app.reconcileAll();
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE", "EXPIRATION"]);
});

test("test event, and removing the webhook stops pending deliveries", async () => {
  const s = await setup();
  assert.equal((await s.call("POST", "/v1/webhook/test")).body.sent, 1);
  assert.deepEqual(s.types(), ["TEST"]);
  s.fail(500);
  await s.post(notification("SUBSCRIBED", { status: 1 }));
  assert.equal((await s.call("DELETE", "/v1/webhook")).status, 200);
  assert.equal((await s.call("GET", "/v1/webhook/events?status=failed")).body.events[0].last_error, "webhook removed");
  assert.equal((await s.call("POST", "/v1/webhook/test")).status, 400);
});

test("renewal margin: off by default; when on, a late renewal keeps access, visibly, and EXPIRATION waits", async () => {
  const s = await setup();
  await s.post(notification("SUBSCRIBED", { status: 1, tx: { expiresDate: Date.now() + 3_600_000 } }));
  s.advance(2 * 3_600_000); // renewal notice is late
  const sub = async () => (await s.call("GET", "/v1/customers/user-1")).body;
  assert.equal((await sub()).entitlements.pro.active, false); // default 0: no unpaid access

  assert.equal((await s.call("PATCH", "/v1/app", { renewal_margin_hours: 99 })).status, 400);
  assert.equal((await s.call("PATCH", "/v1/app", { renewal_margin_hours: 6 })).body.renewal_margin_hours, 6);
  let c = await sub();
  assert.deepEqual([c.entitlements.pro.active, c.entitlements.pro.renewal_margin], [true, true]);
  assert.equal(c.subscriptions["1000"].status, "pending_renewal");
  assert.ok(c.subscriptions["1000"].renewal_margin_until);
  await s.app.reconcileAll();
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE"]); // no EXPIRATION while the API still says active

  s.advance(6 * 3_600_000);
  c = await sub();
  assert.equal(c.entitlements.pro.active, false);
  await s.app.reconcileAll();
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE", "EXPIRATION"]);
});

test("renewal margin never covers cancellations or failed charges", async () => {
  const s = await setup({ webhook: false });
  await s.call("PATCH", "/v1/app", { renewal_margin_hours: 24 });
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { expiresDate: t + 1000 }, renewal: { autoRenewStatus: 0 } }));
  s.advance(3_600_000);
  assert.equal((await s.call("GET", "/v1/customers/user-1")).body.entitlements.pro.active, false);
  await s.post(notification("DID_FAIL_TO_RENEW", { status: 3, signedDate: t + 2000, tx: { expiresDate: t + 1000 } }));
  assert.equal((await s.call("GET", "/v1/customers/user-1")).body.entitlements.pro.active, false);
});

test("store EXPIRED late in a long margin is still announced once", async () => {
  const s = await setup();
  await s.call("PATCH", "/v1/app", { renewal_margin_hours: 72 });
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { expiresDate: t + 1000 } }));
  s.advance(60 * 3_600_000);
  await s.app.reconcileAll();
  await s.post(notification("EXPIRED", { subtype: "VOLUNTARY", status: 2, signedDate: s.now(), tx: { expiresDate: t + 1000 } }));
  await s.app.reconcileAll();
  await s.app.reconcileAll();
  assert.deepEqual(s.types(), ["INITIAL_PURCHASE", "EXPIRATION"]);
});

test("panel reads: list matches detail status, events paginate newest first, other apps never visible", async () => {
  const s = await setup({ webhook: false });
  await s.call("PATCH", "/v1/app", { renewal_margin_hours: 6 });
  const t = Date.now();
  await s.post(notification("SUBSCRIBED", { status: 1, signedDate: t, tx: { originalTransactionId: "m", expiresDate: t + 1000 } })); // goes into margin
  await s.post(notification("DID_FAIL_TO_RENEW", { status: 4, signedDate: t, tx: { originalTransactionId: "g", appAccountToken: "user-2" },
    renewal: { gracePeriodExpiresDate: t + 6 * DAY } }));
  s.advance(3_600_000);
  const hash = (k: string) => createHash("sha256").update(k).digest("hex");
  s.raw.exec(`INSERT INTO apps (id, name, created_at) VALUES ('app2', 'Other', 0); INSERT INTO api_keys VALUES ('${hash("sk_other")}', 'app2', 'sk', 0);
    INSERT INTO subscriptions (app_id, store, original_tx_id, app_user_id, product_id, status, environment, signed_date) VALUES ('app2', 'app_store', 'secret', 'user-1', 'x', 'active', 'Sandbox', 0);`);

  const list = (await s.call("GET", "/v1/subscriptions")).body.subscriptions;
  assert.deepEqual(list.map((x: any) => x.id), ["g", "m"]); // newest first, app1 only
  for (const row of list) {
    const detail = (await s.call("GET", `/v1/customers/${encodeURIComponent(row.app_user_id)}`)).body.subscriptions[row.id];
    const { id, app_user_id, ...rest } = row;
    assert.deepEqual(rest, detail, row.id);
  }
  assert.deepEqual(list.map((x: any) => x.status), ["grace", "pending_renewal"]);
  assert.deepEqual((await s.call("GET", "/v1/subscriptions?app_user_id=user-2")).body.subscriptions.map((x: any) => x.id), ["g"]);

  const p1 = (await s.call("GET", "/v1/events?limit=1")).body;
  assert.equal(p1.events[0].type, "DID_FAIL_TO_RENEW");
  assert.equal(p1.events[0].payload, undefined);
  const p2 = (await s.call("GET", `/v1/events?limit=1&cursor=${p1.next_cursor}`)).body;
  assert.equal(p2.events[0].type, "SUBSCRIBED");
  assert.equal((await s.call("GET", `/v1/events/${encodeURIComponent(p2.events[0].id)}`)).body.payload.notificationType, "SUBSCRIBED");

  const o = (await s.call("GET", "/v1/metrics/overview")).body;
  assert.deepEqual([o.total, o.active, o.billing_issue, o.by_status], [2, 2, 1, { grace: 1, pending_renewal: 1 }]);

  const other = async (path: string) => (await s.app.request(path, { headers: { authorization: "Bearer sk_other" } })).json() as Promise<any>;
  assert.deepEqual((await other("/v1/subscriptions")).subscriptions.map((x: any) => x.id), ["secret"]);
  assert.equal((await other("/v1/events")).events.length, 0);
  assert.equal((await s.app.request(`/v1/events/${encodeURIComponent(p2.events[0].id)}`, { headers: { authorization: "Bearer sk_other" } })).status, 404);
  assert.equal((await s.app.request("/v1/subscriptions", { headers: { authorization: "Bearer pk_test" } })).status, 403);
});
