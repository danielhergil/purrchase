// Apple reconciliation with the App Store Server API mocked by an injected fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify, randomBytes } from "node:crypto";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, jws, notification } from "./helpers.ts";

const ADMIN = "admin-token-for-tests-0123456789abcdef";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const CRED = { key_id: "ABC123DEFG", issuer_id: "57246542-96fe-1a63-e053-0824d011072a", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) as string };

/** Fake App Store Server API: checks the ES256 JWT, pages history 2 items at a time. */
function fakeApple() {
  const history: Record<string, string[]> = { Production: [], Sandbox: [] };
  const statuses: Record<string, Map<string, object>> = { Production: new Map(), Sandbox: new Map() };
  const transactions: Record<string, Map<string, object>> = { Production: new Map(), Sandbox: new Map() };
  const calls: { env: string; body: any; token: string | null }[] = [];
  let failWith = 0;
  let failEnv = ""; // only this environment answers failWith ("" = both)
  const failing = new Set<string>(); // status lookups that answer 500
  const f = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const env = url.host === "api.storekit.apple.com" ? "Production" : url.host === "api.storekit-sandbox.apple.com" ? "Sandbox" : assert.fail(`host ${url.host}`);
    const jwt = new Headers(init.headers).get("authorization")!.replace("Bearer ", "");
    const [h, p, s] = jwt.split(".");
    assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")), "JWT signature");
    const header = JSON.parse(Buffer.from(h, "base64url").toString()), claims = JSON.parse(Buffer.from(p, "base64url").toString());
    assert.deepEqual([header.alg, header.kid, claims.aud, claims.bid, claims.iss], ["ES256", CRED.key_id, "appstoreconnect-v1", "com.example.app", CRED.issuer_id]);
    if (failWith && (!failEnv || failEnv === env)) return new Response("err", { status: failWith });
    const tr = url.pathname.match(/^\/inApps\/v1\/transactions\/(.+)$/);
    if (tr) {
      const res = transactions[env].get(decodeURIComponent(tr[1]));
      return res ? Response.json(res) : new Response('{"errorCode":4040010}', { status: 404 });
    }
    const st = url.pathname.match(/^\/inApps\/v1\/subscriptions\/(.+)$/);
    if (st) {
      if (failing.has(decodeURIComponent(st[1]))) return new Response("err", { status: 500 });
      const res = statuses[env].get(decodeURIComponent(st[1]));
      return res ? Response.json(res) : new Response('{"errorCode":4040005}', { status: 404 });
    }
    assert.equal(url.pathname, "/inApps/v1/notifications/history");
    const body = JSON.parse(String(init.body));
    const token = url.searchParams.get("paginationToken");
    calls.push({ env, body, token });
    const from = token ? Number(token) : 0;
    const items = history[env].slice(from, from + 2);
    const hasMore = from + 2 < history[env].length;
    return Response.json({ notificationHistory: items.map((signedPayload) => ({ signedPayload })), hasMore, ...(hasMore ? { paginationToken: String(from + 2) } : {}) });
  };
  return { f: f as typeof fetch, failing, history, statuses, transactions, calls, fail: (status: number, env = "") => ((failWith = status), (failEnv = env)) };
}

async function setup({ budget = 50 } = {}) {
  const raw = openDb(":memory:");
  migrate(raw);
  const apple = fakeApple();
  let clock = Date.now();
  const inner = sqliteDb(raw);
  const lookups: string[] = []; // processed-id lookups made by reconciliation
  const db = { ...inner, prepare: (sql: string) => (sql.includes("processed = 1 AND id IN") && lookups.push(sql), inner.prepare(sql)) };
  const app = createApp({ db, apple: anchor, adminToken: ADMIN, credentialsKey: randomBytes(32).toString("base64url"), fetch: apple.f, now: () => clock, reconcileBudget: budget });
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const { app: created, keys } = (await call("POST", "/v1/admin/apps", ADMIN, { name: "Demo", apple_bundle_id: "com.example.app" })).body;
  await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["pro"] });
  assert.equal((await call("PUT", "/v1/credentials/app_store", keys.secret, CRED)).status, 200);
  const reconcile = async () => (await call("POST", "/v1/reconcile", keys.secret)).body.app_store;
  const customer = async () => (await call("GET", "/v1/customers/user-1", keys.public)).body;
  const count = (sql: string) => (raw.prepare(sql).get() as { n: number }).n;
  return { lookups, app, apple, call, keys, appId: created.id, reconcile, customer, count, advance: (ms: number) => (clock += ms), now: () => clock };
}

test("recovers a notification that never arrived by push; a second run writes nothing", async () => {
  const s = await setup();
  s.apple.history.Production.push(notification("SUBSCRIBED", { status: 1 }));
  const r = await s.reconcile();
  assert.deepEqual([r.recovered, r.complete, r.error], [1, true, null]);
  assert.equal((await s.customer()).entitlements.pro.active, true);
  assert.equal(s.count("SELECT COUNT(*) AS n FROM events WHERE source = 'reconcile'"), 1);

  for (let i = 0; i < 1; i++) s.apple.history.Production.push(notification("DID_RENEW", { status: 1, tx: { originalTransactionId: "x" } }));
  await s.reconcile();
  s.lookups.length = 0;
  const again = await s.reconcile();
  assert.deepEqual([again.recovered, again.already_had], [0, 2]);
  assert.equal(s.lookups.length, 1); // one page of 2 already-processed items → one D1 lookup, not two
  const info = (await s.call("GET", "/v1/app", s.keys.secret)).body.reconcile[0];
  assert.equal(info.recovered_total, 2);
});

test("walks every page in both environments; first run backfills 30 days; overlap on later runs", async () => {
  const s = await setup();
  for (let i = 0; i < 5; i++) s.apple.history.Production.push(notification("DID_RENEW", { status: 1, tx: { originalTransactionId: `p${i}` } }));
  s.apple.history.Sandbox.push(notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: "sb" } }));
  const r = await s.reconcile();
  assert.equal(r.recovered, 6);
  assert.deepEqual(s.apple.calls.map((c) => `${c.env}:${c.token}`), ["Production:null", "Production:2", "Production:4", "Sandbox:null"]);
  const first = s.apple.calls[0].body;
  assert.equal(first.onlyFailures, false); // first run: full 30-day backfill
  assert.equal(first.endDate - first.startDate, 30 * DAY);

  s.advance(DAY);
  s.apple.calls.length = 0;
  await s.reconcile();
  const second = s.apple.calls[0].body;
  assert.equal(second.onlyFailures, true);
  assert.equal(second.startDate, first.endDate - 7 * DAY); // previous run start minus the overlap
});

test("an Apple error keeps the cursor; the next run repeats the window", async () => {
  const s = await setup();
  await s.reconcile(); // sets cursor
  const cursor = s.apple.calls[0].body.endDate;
  s.advance(DAY);
  s.apple.fail(500);
  const r = await s.reconcile();
  assert.equal(r.complete, false);
  assert.match(r.error, /500/);
  assert.match((await s.call("GET", "/v1/app", s.keys.secret)).body.reconcile[0].last_error, /500/);
  s.apple.fail(0);
  s.apple.calls.length = 0;
  s.advance(DAY);
  await s.reconcile();
  assert.equal(s.apple.calls[0].body.startDate, cursor - 7 * DAY);
});

test("a Production error does not stop the Sandbox scan; the cursor stays until both succeed", async () => {
  const s = await setup();
  s.apple.history.Sandbox.push(notification("SUBSCRIBED", { status: 1 }));
  s.apple.fail(401, "Production");
  const r = await s.reconcile();
  assert.deepEqual([r.recovered, r.complete], [1, false]);
  assert.match(r.error, /Production: 401/);
  s.apple.fail(0);
  s.apple.calls.length = 0;
  const again = await s.reconcile(); // cursor did not move: full window again, the Sandbox item is already there
  assert.deepEqual([again.recovered, again.already_had, again.complete, again.error], [0, 1, true, null]);
  assert.equal(s.apple.calls[0].body.onlyFailures, false);
});

test("budget: verifies at most N per run, the rest come next run without moving the cursor", async () => {
  const s = await setup({ budget: 2 });
  for (let i = 0; i < 3; i++) s.apple.history.Production.push(notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: `b${i}` } }));
  const r1 = await s.reconcile();
  assert.deepEqual([r1.recovered, r1.complete], [2, false]);
  const r2 = await s.reconcile();
  assert.deepEqual([r2.recovered, r2.already_had, r2.complete], [1, 2, true]);
});

test("invalid items are skipped; an old notification recovered late does not roll state back", async () => {
  const s = await setup();
  const t = s.now();
  // Push delivered the refund; history replays an older purchase.
  await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("REFUND", { status: 5, signedDate: t + 60_000, tx: { revocationDate: t } }) });
  s.apple.history.Production.push("not.a.jws", notification("SUBSCRIBED", { status: 1, signedDate: t }), notification("SUBSCRIBED", { status: 1, bundleId: "com.other" }));
  const r = await s.reconcile();
  assert.deepEqual([r.recovered, r.invalid, r.complete], [1, 2, true]);
  assert.equal((await s.customer()).entitlements.pro.active, false);
});

test("credentials and wiring: bad .p8 rejected; no credentials → skipped; reconcileAll covers every app", async () => {
  const s = await setup();
  const bad = await s.call("PUT", "/v1/credentials/app_store", s.keys.secret, { ...CRED, private_key: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----" });
  assert.equal(bad.status, 400);
  assert.equal((await s.call("PUT", "/v1/credentials/app_store", s.keys.secret, { ...CRED, key_id: "short" })).status, 400);
  assert.equal((await s.call("PUT", "/v1/credentials/app_store", s.keys.public, CRED)).status, 403);
  assert.ok(!JSON.stringify((await s.call("GET", "/v1/app", s.keys.secret)).body).includes("PRIVATE KEY"));

  const other = (await s.call("POST", "/v1/admin/apps", ADMIN, { name: "NoCreds" })).body;
  assert.match((await s.call("POST", "/v1/reconcile", other.keys.secret)).body.app_store.skipped, /credentials/);

  s.apple.history.Production.push(notification("SUBSCRIBED", { status: 1 }));
  const all = await s.app.reconcileAll();
  assert.deepEqual(Object.keys(all), [s.appId]);
  assert.equal((all[s.appId].app_store as { recovered: number }).recovered, 1);
});

test("import: existing subscribers come from Apple's status API, with the RevenueCat user id when Apple has none", async () => {
  const s = await setup();
  const now = Date.now();
  const tx = (o: object) => jws({ originalTransactionId: "5000", transactionId: "5001", productId: "pro_monthly", type: "Auto-Renewable Subscription",
    expiresDate: now + 20 * DAY, environment: "Sandbox", signedDate: now, price: 9990, currency: "EUR", ...o });
  s.apple.statuses.Sandbox.set("5001", { environment: "Sandbox", bundleId: "com.example.app", data: [{ subscriptionGroupIdentifier: "g",
    lastTransactions: [{ originalTransactionId: "5000", status: 1, signedTransactionInfo: tx({}), signedRenewalInfo: jws({ autoRenewStatus: 1, signedDate: now }) }] }] });
  s.apple.statuses.Production.set("other-app", { environment: "Production", bundleId: "com.other", data: [] });

  const imp = (items: unknown) => s.call("POST", "/v1/import", s.keys.secret, { items });
  const r = await imp([{ store: "app_store", id: "5001", app_user_id: "user-1" }, { store: "app_store", id: "nope" }, { store: "app_store", id: "other-app" }]);
  assert.deepEqual(r.body.results.map((x: any) => x.result), ["imported", "not_found", "bundle_mismatch"]);
  const c = await s.customer();
  assert.equal(c.entitlements.pro.active, true);
  assert.equal(c.subscriptions["5000"].environment, "Sandbox"); // found after Production said 404

  assert.equal((await imp([{ store: "app_store", id: "5001", app_user_id: "user-1" }])).body.results[0].result, "imported"); // idempotent
  s.apple.statuses.Sandbox.set("bad", { environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ status: 1, signedTransactionInfo: "x.y.z" }] }] });
  assert.equal((await imp([{ store: "app_store", id: "bad" }])).body.results[0].result, "invalid");
  assert.equal((await imp([])).status, 400);
  assert.equal((await imp(Array(21).fill({ store: "app_store", id: "1" }))).status, 400);
  assert.equal((await s.call("POST", "/v1/import", s.keys.public, { items: [{ store: "app_store", id: "1" }] })).status, 403);
});

test("import: a newer notification is never overwritten by an older imported state", async () => {
  const s = await setup();
  const now = Date.now();
  s.apple.history.Production.length = 0;
  assert.equal((await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("DID_CHANGE_RENEWAL_STATUS",
    { status: 1, signedDate: now + 60_000, tx: { originalTransactionId: "6000" }, renewal: { autoRenewStatus: 0 } }) })).status, 200);
  s.apple.statuses.Sandbox.set("6000", { environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ status: 1,
    signedTransactionInfo: jws({ originalTransactionId: "6000", productId: "pro_monthly", type: "Auto-Renewable Subscription", appAccountToken: "user-1",
      expiresDate: now + 20 * DAY, environment: "Sandbox", signedDate: now }), signedRenewalInfo: jws({ autoRenewStatus: 1, signedDate: now }) }] }] });
  const r = await s.call("POST", "/v1/import", s.keys.secret, { items: [{ store: "app_store", id: "6000" }] });
  assert.equal(r.body.results[0].result, "imported"); // verified and applied, but older: ignored by the guard
  assert.equal((await s.customer()).subscriptions["6000"].auto_renew, false);
});

test("import: a lifetime purchase (not in the statuses API) imports from Get Transaction Info", async () => {
  const s = await setup();
  await s.call("PUT", "/v1/products/app_store/lifetime", s.keys.secret, { entitlements: ["pro"] });
  const now = Date.now();
  s.apple.transactions.Production.set("7000", { signedTransactionInfo: jws({ originalTransactionId: "7000", transactionId: "7000", productId: "lifetime",
    type: "Non-Consumable", bundleId: "com.example.app", environment: "Production", signedDate: now, purchaseDate: now }) });
  s.apple.transactions.Production.set("coins", { signedTransactionInfo: jws({ originalTransactionId: "c", productId: "coins", type: "Consumable",
    bundleId: "com.example.app", environment: "Production", signedDate: now }) });
  const r = await s.call("POST", "/v1/import", s.keys.secret, { items: [{ store: "app_store", id: "7000", app_user_id: "user-1" }, { store: "app_store", id: "coins" }] });
  assert.deepEqual(r.body.results.map((x: any) => x.result), ["imported", "not_tracked"]);
  const c = await s.customer();
  assert.deepEqual([c.entitlements.pro.active, c.entitlements.pro.expires_at], [true, null]);
});

test("status check: a lost renewal and a lost refund are recovered; unknown rows rotate; a fresh row isn't checked", async () => {
  const s = await setup();
  const push = (p: string) => s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: p });
  const t0 = s.now();
  await push(notification("SUBSCRIBED", { status: 1, signedDate: t0, tx: { originalTransactionId: "7000", expiresDate: t0 + DAY / 2 } }));
  await push(notification("SUBSCRIBED", { status: 1, signedDate: t0, tx: { originalTransactionId: "7100", appAccountToken: "user-2", expiresDate: t0 + DAY / 2 } }));
  await push(notification("SUBSCRIBED", { status: 1, signedDate: t0, tx: { originalTransactionId: "7200", appAccountToken: "user-3", expiresDate: t0 + DAY / 2 } }));
  await push(notification("SUBSCRIBED", { status: 1, signedDate: t0, tx: { originalTransactionId: "7300", appAccountToken: "user-4", expiresDate: t0 + 20 * DAY } }));
  s.advance(DAY); // the DID_RENEW push for 7000 never arrived: access lapsed
  assert.equal((await s.customer()).entitlements.pro?.active ?? false, false);

  const t1 = s.now();
  const status = (orig: string, tx: object) => ({ environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ originalTransactionId: orig, status: 1,
    signedTransactionInfo: jws({ originalTransactionId: orig, transactionId: `${orig}-2`, productId: "pro_monthly", type: "Auto-Renewable Subscription",
      environment: "Sandbox", signedDate: t1, ...tx }), signedRenewalInfo: jws({ autoRenewStatus: 1, signedDate: t1 }) }] }] });
  s.apple.statuses.Sandbox.set("7000", status("7000", { appAccountToken: "user-1", expiresDate: t1 + 30 * DAY }));
  s.apple.statuses.Sandbox.set("7100", status("7100", { appAccountToken: "user-2", expiresDate: t1 + 30 * DAY, revocationDate: t1 - 1000, revocationReason: 0 }));
  // 7200: Apple answers 404. 7300: expires in 20 days, not due.
  const r = await s.reconcile();
  assert.deepEqual([r.refreshed, r.recovered, r.complete, r.error], [3, 2, true, null]);
  assert.equal((await s.customer()).entitlements.pro.active, true);
  const user2 = (await s.call("GET", "/v1/customers/user-2", s.keys.public)).body;
  assert.equal(user2.entitlements.pro?.active ?? false, false);
  assert.ok(s.count("SELECT COUNT(*) AS n FROM subscription_events WHERE original_tx_id = '7000' AND type = 'RENEWAL'") >= 1);
  assert.equal(s.count(`SELECT COUNT(*) AS n FROM subscriptions WHERE original_tx_id = '7200' AND checked_at = ${s.now()} AND signed_date = ${t0}`), 1);

  const again = await s.reconcile(); // 7000 renewed, 7100 revoked: only 7200 is still due
  assert.equal(again.refreshed, 1);

  // A renewal Apple signed before our 404 check, delivered late, still applies (the check never touched signed_date).
  await push(notification("DID_RENEW", { status: 1, signedDate: t1 - 1000, tx: { originalTransactionId: "7200", appAccountToken: "user-3", expiresDate: t1 + 30 * DAY } }));
  assert.equal((await s.call("GET", "/v1/customers/user-3", s.keys.public)).body.entitlements.pro.active, true);
});

test("status check: one failing lookup doesn't hold back the history cursor; invalid rows rotate", async () => {
  const s = await setup();
  const push = (p: string) => s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: p });
  const t0 = s.now();
  for (const id of ["8000", "8100", "8200"])
    await push(notification("SUBSCRIBED", { status: 1, signedDate: t0, tx: { originalTransactionId: id, expiresDate: t0 + DAY / 2 } }));
  s.advance(DAY);
  s.apple.statuses.Sandbox.set("8000", { environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ status: 1, signedTransactionInfo: "x.y.z" }] }] });
  s.apple.failing.add("8100");
  const r = await s.reconcile();
  assert.equal(r.complete, true); // history scan finished: cursor advances
  assert.match(r.error, /500/);
  assert.equal(r.invalid, 1);
  assert.ok((await s.call("GET", "/v1/app", s.keys.secret)).body.reconcile.find((x: any) => x.store === "app_store").cursor);
  // 8000 (invalid) was checked: 8100 and 8200 now come first.
  const order = (s.count("SELECT COUNT(*) AS n FROM subscriptions WHERE original_tx_id = '8000' AND checked_at IS NOT NULL"));
  assert.equal(order, 1);
  s.apple.failing.delete("8100");
  s.advance(1000);
  const r2 = await s.reconcile();
  assert.deepEqual([r2.refreshed, r2.error], [3, null]);
});

// ---- POST /v1/purchases: the SDK reports a purchase; the store's signature is the proof, the first link wins.
const sdkTx = (o: object = {}) => jws({ originalTransactionId: "9000", transactionId: "9000", productId: "pro_monthly", type: "Auto-Renewable Subscription",
  bundleId: "com.example.app", environment: "Sandbox", signedDate: Date.now(), expiresDate: Date.now() + 20 * DAY, ...o });
const buy = (s: Awaited<ReturnType<typeof setup>>, user: string, signed: string, key = s.keys.public) => {
  // The fake Apple knows every auto-renewable the SDK posts, as the real one would.
  try {
    const p = JSON.parse(Buffer.from(signed.split(".")[1], "base64url").toString());
    if (p.type === "Auto-Renewable Subscription" && !s.apple.statuses.Sandbox.has(p.originalTransactionId))
      s.apple.statuses.Sandbox.set(p.originalTransactionId, { environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ status: 1, signedTransactionInfo: signed }] }] });
  } catch { /* garbage on purpose */ }
  return s.call("POST", "/v1/purchases", key, { store: "app_store", app_user_id: user, signed_transaction: signed });
};
const mine = async (s: Awaited<ReturnType<typeof setup>>, user: string) => (await s.call("GET", `/v1/customers/${user}`, s.keys.public)).body;

test("sdk purchase: pk_ links a verified transaction, answers the customer, repeats cost nothing", async () => {
  const s = await setup();
  const tx = sdkTx();
  const r = await buy(s, "user-9", tx); // no statuses in the fake Apple: falls back to the transaction itself
  assert.equal(r.status, 200);
  assert.equal(r.body.result, "linked");
  assert.equal(r.body.entitlements.pro.active, true);
  s.apple.calls.length = 0;
  const again = await buy(s, "user-9", tx);
  assert.equal(again.body.result, "already_linked"); // fresh and same user: no call to Apple
  assert.equal(again.body.entitlements.pro.active, true);
  assert.equal(s.count("SELECT COUNT(*) AS n FROM subscription_events WHERE source = 'sdk' AND type = 'INITIAL_PURCHASE'"), 1);
});

test("sdk purchase: full state comes from Apple's statuses when the app has credentials", async () => {
  const s = await setup();
  s.apple.statuses.Sandbox.set("9000", { environment: "Sandbox", bundleId: "com.example.app", data: [{ lastTransactions: [{ status: 1,
    signedTransactionInfo: sdkTx(), signedRenewalInfo: jws({ autoRenewStatus: 0, signedDate: Date.now() }) }] }] });
  assert.equal((await buy(s, "user-9", sdkTx())).status, 200);
  assert.equal((await mine(s, "user-9")).subscriptions["9000"].auto_renew, false);
});

test("sdk purchase (policy keep): another customer, or the purchase's own account id, gets 409 and nothing moves", async () => {
  const s = await setup();
  assert.equal((await s.call("PATCH", "/v1/app", s.keys.secret, { transfer_policy: "keep" })).status, 200);
  assert.equal((await buy(s, "user-9", sdkTx())).status, 200);
  const thief = await buy(s, "friend", sdkTx());
  assert.equal(thief.status, 409);
  assert.equal(Object.keys((await mine(s, "friend")).subscriptions).length, 0);
  assert.equal((await mine(s, "user-9")).entitlements.pro.active, true);
  // A later notification carrying another account id cannot move it either.
  await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("DID_RENEW", { status: 1, tx: { originalTransactionId: "9000", appAccountToken: "user-1" } }) });
  assert.equal((await mine(s, "user-9")).subscriptions["9000"].status, "active");
  assert.equal(Object.keys((await mine(s, "user-1")).subscriptions).length, 0);
  // A purchase that carries its own account id cannot be claimed under a different one.
  assert.equal((await buy(s, "user-8", sdkTx({ originalTransactionId: "9001", appAccountToken: "user-1" }))).status, 409);
});

test("sdk purchase: rejects wrong bundle, garbage, bad user id, missing body; pk_ still cannot do anything else", async () => {
  const s = await setup();
  assert.equal((await buy(s, "user-9", sdkTx({ bundleId: "com.other.app" }))).body.error, "bundle_mismatch");
  assert.equal((await buy(s, "user-9", "not.a.jws-but-long-enough-xxxxxxxx")).status, 400);
  assert.equal((await buy(s, "", sdkTx())).status, 400);
  assert.equal((await s.call("POST", "/v1/purchases", s.keys.public)).status, 400);
  assert.equal((await buy(s, "user-9", sdkTx(), "pk_wrong")).status, 401);
  assert.equal((await s.call("POST", "/v1/import", s.keys.public, { items: [{ store: "app_store", id: "1" }] })).status, 403);
  assert.equal((await s.call("POST", "/v1/reconcile", s.keys.public)).status, 403);
});

test("sdk purchase: with credentials a stale lifetime JWS cannot bring back a refunded purchase; Apple down answers 503", async () => {
  const s = await setup();
  await s.call("PUT", "/v1/products/app_store/lifetime", s.keys.secret, { entitlements: ["pro"] });
  const base = { originalTransactionId: "L1", transactionId: "L1", productId: "lifetime", type: "Non-Consumable", bundleId: "com.example.app", environment: "Sandbox" };
  const stale = jws({ ...base, signedDate: Date.now(), purchaseDate: Date.now() });
  s.apple.transactions.Sandbox.set("L1", { signedTransactionInfo: jws({ ...base, signedDate: Date.now() + 1000, purchaseDate: Date.now(), revocationDate: Date.now(), revocationReason: 0 }) });
  const lr = await buy(s, "user-9", stale); assert.equal(lr.status, 200, JSON.stringify(lr.body));
  assert.equal(Object.values((await mine(s, "user-9")).entitlements).some((e: any) => e.active), false); // Apple says refunded
  s.apple.fail(500);
  assert.equal((await buy(s, "user-9", sdkTx({ originalTransactionId: "9100" }))).status, 503);
});

// ---- POST /v1/identify: tokens and anonymous merge
const ANON1 = "$anon_6f1c2b9e-1d3a-4c55-9a07-3b2f6f0a9d11";
const identify = (s: Awaited<ReturnType<typeof setup>>, body: object, key = s.keys.public) => s.call("POST", "/v1/identify", key, body);

test("identify: one stable account token per customer; created only the first time; bad ids refused", async () => {
  const s = await setup();
  const a = await identify(s, { app_user_id: "uid-1" });
  assert.deepEqual([a.status, a.body.created], [200, true]);
  assert.match(a.body.account_token, /^[0-9a-f-]{36}$/);
  const b = await identify(s, { app_user_id: "uid-1" });
  assert.deepEqual([b.body.created, b.body.account_token], [false, a.body.account_token]);
  for (const bad of ["", "null", "Guest", "a/b", "x".repeat(101), "$secret", "undefined", "[object Object]"])
    assert.equal((await identify(s, { app_user_id: bad })).status, 400, bad);
  assert.equal((await identify(s, { app_user_id: "uid-2", anonymous_id: "uid-1" })).status, 400); // only anonymous ids can be merged
  assert.equal((await identify(s, { app_user_id: ANON1 })).status, 200); // an anonymous id may ask for its own token
});

test("identify: an anonymous customer's purchases and token move to the account; later notifications land on it", async () => {
  const s = await setup();
  const anonTok = (await identify(s, { app_user_id: ANON1 })).body.account_token;
  assert.equal((await buy(s, ANON1, sdkTx())).status, 200);
  assert.equal((await mine(s, ANON1)).entitlements.pro.active, true);
  const r = await identify(s, { app_user_id: "uid-1", anonymous_id: ANON1 });
  assert.equal(r.body.entitlements.pro.active, true);
  assert.equal(Object.keys((await mine(s, ANON1)).subscriptions).length, 0);
  // The device still sets the old anonymous token on a purchase made right now: it belongs to uid-1.
  await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: "A2", appAccountToken: anonTok } }) });
  assert.deepEqual(Object.keys((await mine(s, "uid-1")).subscriptions).sort(), ["9000", "A2"]);
  assert.equal((await identify(s, { app_user_id: "uid-1" })).body.account_token, r.body.account_token); // stable
});

test("sdk purchase (policy transfer, the default): the last real customer to present it takes it; an anonymous owner moves whole; TRANSFER goes out", async () => {
  const s = await setup();
  assert.equal((await s.call("PUT", "/v1/webhook", s.keys.secret, { url: "https://example.com/hook" })).status, 200);
  assert.equal((await buy(s, "user-9", sdkTx())).status, 200);
  const r = await buy(s, "friend", sdkTx());
  assert.deepEqual([r.status, r.body.entitlements.pro.active], [200, true]);
  assert.equal(Object.keys((await mine(s, "user-9")).subscriptions).length, 0); // the previous owner loses it
  assert.equal(s.count("SELECT COUNT(*) AS n FROM webhook_events WHERE type = 'TRANSFER'"), 1);
  // Anonymous owner: it always cedes, but only the purchase presented; its other purchases and its token stay with it.
  const anonTok = (await identify(s, { app_user_id: ANON1 })).body.account_token;
  assert.equal((await buy(s, ANON1, sdkTx({ originalTransactionId: "9200" }))).status, 200);
  assert.equal((await buy(s, ANON1, sdkTx({ originalTransactionId: "9201" }))).status, 200);
  assert.equal((await buy(s, "uid-2", sdkTx({ originalTransactionId: "9200" }))).status, 200);
  assert.deepEqual(Object.keys((await mine(s, "uid-2")).subscriptions), ["9200"]);
  assert.deepEqual(Object.keys((await mine(s, ANON1)).subscriptions), ["9201"]);
  // The device that owns ANON1 keeps paying with its token: that is still ANON1's, not uid-2's.
  await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: "A3", appAccountToken: anonTok } }) });
  assert.deepEqual(Object.keys((await mine(s, ANON1)).subscriptions).sort(), ["9201", "A3"]);
});

test("admin: PUT owner moves or unlinks a purchase (sk_ only)", async () => {
  const s = await setup();
  await buy(s, "user-9", sdkTx());
  const put = (key: string, body: object) => s.call("PUT", "/v1/subscriptions/app_store/9000/owner", key, body);
  assert.equal((await put(s.keys.public, { app_user_id: "x" })).status, 403);
  assert.equal((await put(s.keys.secret, { app_user_id: "right-user" })).status, 200);
  assert.equal(Object.keys((await mine(s, "right-user")).subscriptions).length, 1);
  assert.equal((await put(s.keys.secret, { app_user_id: null })).status, 200);
  assert.equal(Object.keys((await mine(s, "right-user")).subscriptions).length, 0);
  assert.equal((await s.call("PUT", "/v1/subscriptions/app_store/nope/owner", s.keys.secret, { app_user_id: "x" })).status, 404);
  assert.equal((await put(s.keys.secret, { app_user_id: 5 })).status, 400);
});

// ---- Customer attributes
test("attributes: pk_ writes, only sk_ reads; limits, reserved keys, immutability, deletion, merge with the account", async () => {
  const s = await setup();
  const put = (id: string, attributes: object, key = s.keys.public) => s.call("PUT", `/v1/customers/${id}/attributes`, key, { attributes });
  const read = async (id: string) => (await s.call("GET", `/v1/customers/${id}/attributes`, s.keys.secret)).body.attributes;
  assert.equal((await put("uid-1", { $email: "a@b.c", plan_hint: "x", $idfa: "AAA" })).status, 200);
  assert.deepEqual(await read("uid-1"), { $email: "a@b.c", $idfa: "AAA", plan_hint: "x" });
  assert.equal((await s.call("GET", "/v1/customers/uid-1/attributes", s.keys.public)).status, 403); // write-only from the app
  await put("uid-1", { $idfa: "BBB", $email: "new@b.c" });
  assert.deepEqual([(await read("uid-1")).$idfa, (await read("uid-1")).$email], ["AAA", "new@b.c"]); // device ids never change
  await put("uid-1", { plan_hint: null, $email: "" });
  assert.deepEqual(await read("uid-1"), { $idfa: "AAA" });
  for (const bad of [{ "$nope": "x" }, { "1bad": "x" }, { "has space": "x" }, { k: "x".repeat(501) }, { k: 5 }, { ["a".repeat(41)]: "x" }])
    assert.equal((await put("uid-1", bad)).status, 400, JSON.stringify(Object.keys(bad)));
  const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, "v"]));
  assert.equal((await put("uid-2", many)).status, 400); // 50 custom attributes max
  // Anonymous attributes follow the customer to the account; the account's own values win.
  await put(ANON1, { a: "anon", b: "anon" });
  await put("uid-3", { b: "account" });
  await identify(s, { app_user_id: "uid-3", anonymous_id: ANON1 });
  assert.deepEqual(await read("uid-3"), { a: "anon", b: "account" });
});

test("sdk purchase: a new purchase carrying another customer's token follows the policy, the same on every call", async () => {
  for (const [policy, want] of [["transfer", 200], ["keep", 409]] as const) {
    const s = await setup();
    await s.call("PATCH", "/v1/app", s.keys.secret, { transfer_policy: policy });
    const tok = (await identify(s, { app_user_id: "owner" })).body.account_token;
    const tx = sdkTx({ originalTransactionId: "9300", appAccountToken: tok });
    assert.deepEqual([(await buy(s, "other", tx)).status, (await buy(s, "other", tx)).status], [want, want], policy);
  }
});

// ---- agent-facing: every error carries a hint; /v1/check says what is missing and how to fix it.
test("errors carry a hint; the original error stays", async () => {
  const s = await setup();
  const r = await s.call("GET", "/v1/app", s.keys.public);
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "this endpoint needs a secret key (sk_)");
  assert.match(r.body.hint, /secret key/);
  assert.match((await s.call("GET", "/v1/app", "nope")).body.hint, /Authorization: Bearer/);
  assert.match((await s.call("POST", "/v1/identify", s.keys.public, { app_user_id: "guest" })).body.hint, /reserved word/);
  assert.equal((await s.call("GET", "/v1/customers/x", s.keys.public)).body.hint, undefined); // success is untouched
});

test("check: lists what is missing with a fix, turns ok when wired", async () => {
  const s = await setup();
  const first = (await s.call("GET", "/v1/check", s.keys.secret)).body;
  const by = (b: any) => Object.fromEntries(b.checks.map((k: any) => [k.id, k]));
  assert.equal(first.ok, true); // setup already has bundle id, product, credentials; the key is set
  assert.equal(by(first)["app_store.notifications"].status, "recommended");
  assert.match(by(first)["app_store.notifications"].fix, new RegExp(`/v1/apple/${s.appId}/notifications`));
  assert.equal(by(first)["sdk.first_purchase"].status, "recommended");
  assert.equal((await s.call("GET", "/v1/check", s.keys.public)).status, 403);
  await buy(s, "user-1", sdkTx());
  assert.equal(by((await s.call("GET", "/v1/check", s.keys.secret)).body)["sdk.first_purchase"].status, "ok");
  await s.call("PATCH", "/v1/app", s.keys.secret, { apple_bundle_id: null });
  const broken = (await s.call("GET", "/v1/check", s.keys.secret)).body;
  assert.equal(broken.ok, false);
  assert.equal(by(broken)["app_store.bundle_id"].status, "missing");
});

test("check: sdk.first_purchase turns ok when Apple's notification beat the SDK (already_linked, no sdk event)", async () => {
  const s = await setup();
  const tok = (await identify(s, { app_user_id: "user-1" })).body.account_token;
  await s.call("POST", `/v1/apple/${s.appId}/notifications`, undefined, { signedPayload: notification("SUBSCRIBED", { status: 1, tx: { originalTransactionId: "9000", appAccountToken: tok } }) });
  const by = async () => Object.fromEntries((await s.call("GET", "/v1/check", s.keys.secret)).body.checks.map((k: any) => [k.id, k.status]));
  assert.equal((await by())["sdk.first_purchase"], "recommended");
  const r = await buy(s, "user-1", sdkTx());
  assert.equal(r.body.result, "already_linked");
  assert.equal(s.count("SELECT COUNT(*) AS n FROM subscription_events WHERE source = 'sdk'"), 0);
  assert.equal((await by())["sdk.first_purchase"], "ok");
});

test("background report never takes a purchase from a real customer; an explicit restore applies the policy", async () => {
  const s = await setup();
  const tx = sdkTx({ originalTransactionId: "8800", transactionId: "8800" });
  assert.equal((await buy(s, "user-a", tx)).status, 200);
  const post = (user: string, extra: object) => s.call("POST", "/v1/purchases", s.keys.public, { store: "app_store", app_user_id: user, signed_transaction: tx, ...extra });
  const blocked = await post("$anon_11111111-1111-4111-8111-111111111111", { background: true });
  assert.equal(blocked.status, 409); // policy is transfer, yet an automatic sync leaves a real customer's purchase alone
  assert.match(blocked.body.hint, /automatic sync/);
  assert.equal((await mine(s, "user-a")).entitlements.pro.active, true);
  assert.equal((await post("user-b", {})).status, 200); // the user pressed restore: policy transfer applies
  assert.equal((await mine(s, "user-b")).entitlements.pro.active, true);
  assert.deepEqual((await mine(s, "user-a")).entitlements, {});
  // an anonymous owner still cedes to a background report
  const anon = "$anon_22222222-2222-4222-8222-222222222222";
  const tx2 = sdkTx({ originalTransactionId: "8801", transactionId: "8801" });
  assert.equal((await buy(s, anon, tx2)).status, 200);
  assert.equal((await s.call("POST", "/v1/purchases", s.keys.public, { store: "app_store", app_user_id: "user-c", signed_transaction: tx2, background: true })).status, 200);
});
