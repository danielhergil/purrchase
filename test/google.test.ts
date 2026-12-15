// Google Play end to end through HTTP, with Google's OAuth and Play APIs mocked by an injected fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify, randomBytes } from "node:crypto";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { createVault } from "../src/vault.ts";
import { anchor } from "./helpers.ts";

const ADMIN = "admin-token-for-tests-0123456789abcdef";
const PKG = "com.example.app";
const DAY = 86_400_000;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = { type: "service_account", client_email: "play@demo.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };

/** Fake Google: verifies our RS256 JWT, serves purchases by token, records acknowledgements. */
function fakeGoogle() {
  const purchases = new Map<string, Record<string, unknown> | number>(); // number = HTTP error status
  const products = new Map<string, Record<string, unknown>>(); // one-time purchases by token
  const productAcks: string[] = [];
  const acks: string[] = [];
  const voids: string[] = []; // purchase tokens in the voided purchases list
  const fetched: string[] = []; // tokens looked up on subscriptionsv2
  const voidedQueries: URLSearchParams[] = [];
  let voidedStatus = 200;
  let tokenCalls = 0;
  const f = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      tokenCalls++;
      const jwt = new URLSearchParams(String(init.body)).get("assertion")!;
      const [h, p, s] = jwt.split(".");
      assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url")), "JWT signature");
      const claims = JSON.parse(Buffer.from(p, "base64url").toString());
      assert.equal(claims.iss, SA.client_email);
      assert.equal(claims.scope, "https://www.googleapis.com/auth/androidpublisher");
      return Response.json({ access_token: "at-1", expires_in: 3600 });
    }
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer at-1");
    const pack = url.match(/purchases\/products\/([^/]+)\/tokens\/([^/:]+):acknowledge$/);
    if (pack) {
      productAcks.push(decodeURIComponent(pack[2]));
      return new Response("{}");
    }
    const prod = url.match(/purchases\/products\/([^/]+)\/tokens\/([^/:]+)$/);
    if (prod) {
      const p = products.get(decodeURIComponent(prod[2]));
      return p ? Response.json(p) : new Response("not found", { status: 404 });
    }
    const ack = url.match(/purchases\/subscriptions\/([^/]+)\/tokens\/([^/:]+):acknowledge$/);
    if (ack) {
      acks.push(decodeURIComponent(ack[2]));
      return new Response("{}");
    }
    if (url.includes("/purchases/voidedpurchases?")) {
      if (voidedStatus !== 200) return new Response("err", { status: voidedStatus });
      const q = new URL(url).searchParams;
      voidedQueries.push(q);
      assert.equal(q.get("type"), "1");
      const from = Number(q.get("token") ?? 0);
      const next = from + 2 < voids.length ? { nextPageToken: String(from + 2) } : {};
      return Response.json({ voidedPurchases: voids.slice(from, from + 2).map((purchaseToken) => ({ purchaseToken, orderId: "GPA.x" })), tokenPagination: next });
    }
    const get = url.match(/applications\/([^/]+)\/purchases\/subscriptionsv2\/tokens\/(.+)$/);
    assert.ok(get, `unexpected call ${url}`);
    assert.equal(decodeURIComponent(get[1]), PKG);
    fetched.push(decodeURIComponent(get[2]));
    const p = purchases.get(decodeURIComponent(get[2]));
    if (p === undefined) return new Response("not found", { status: 404 });
    return typeof p === "number" ? new Response("err", { status: p }) : Response.json(p);
  };
  return { f: f as typeof fetch, purchases, products, productAcks, acks, voids, fetched, voidedQueries, failVoided: (st: number) => (voidedStatus = st), tokenCalls: () => tokenCalls };
}

const purchase = (state: string, o: { expiry?: number; autoRenew?: boolean; ack?: string; user?: string; linked?: string; product?: string } = {}) => ({
  subscriptionState: `SUBSCRIPTION_STATE_${state}`,
  startTime: new Date(Date.now() - DAY).toISOString(),
  acknowledgementState: `ACKNOWLEDGEMENT_STATE_${o.ack ?? "ACKNOWLEDGED"}`,
  externalAccountIdentifiers: { obfuscatedExternalAccountId: o.user ?? "user-1" },
  testPurchase: {},
  ...(o.linked ? { linkedPurchaseToken: o.linked } : {}),
  lineItems: [{ productId: o.product ?? "pro_monthly", expiryTime: new Date(o.expiry ?? Date.now() + 30 * DAY).toISOString(), autoRenewingPlan: { autoRenewEnabled: o.autoRenew ?? true, recurringPrice: { currencyCode: "EUR", units: "1", nanos: 990000000 } } }],
});

async function setup({ withKey = true, budget = 50 } = {}) {
  const raw = openDb(":memory:");
  migrate(raw);
  const g = fakeGoogle();
  let clock = Date.now();
  const app = createApp({ db: sqliteDb(raw), apple: anchor, adminToken: ADMIN, credentialsKey: withKey ? randomBytes(32).toString("base64url") : undefined, fetch: g.f, now: () => clock, reconcileBudget: budget });
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const { app: created, keys } = (await call("POST", "/v1/admin/apps", ADMIN, { name: "Demo" })).body;
  await call("PATCH", "/v1/app", keys.secret, { google_package_name: PKG });
  await call("PUT", "/v1/products/google_play/pro_monthly", keys.secret, { entitlements: ["pro"] });
  let seq = 0;
  let pushPath = "";
  const upload = async () => {
    const r = await call("PUT", "/v1/credentials/google_play", keys.secret, SA);
    pushPath = r.body.google_push_path;
    return r;
  };
  const rtdn = (n: object, { id = `m${++seq}`, path = () => pushPath } = {}) =>
    app.request(path(), { method: "POST", body: JSON.stringify({ message: { messageId: id, data: Buffer.from(JSON.stringify({ version: "1.0", packageName: PKG, eventTimeMillis: String(Date.now()), ...n })).toString("base64") }, subscription: "projects/x/subscriptions/y" }) });
  const sub = (type: number, token = "tok-1") => ({ subscriptionNotification: { version: "1.0", notificationType: type, purchaseToken: token } });
  const customer = async () => (await call("GET", "/v1/customers/user-1", keys.public)).body;
  const reconcile = async () => (await call("POST", "/v1/reconcile", keys.secret)).body.google_play;
  return { raw, g, call, keys, appId: created.id, upload, rtdn, sub, customer, reconcile, advance: (ms: number) => (clock += ms) };
}

test("purchase: acknowledged once, grants pro; sandbox flagged", async () => {
  const s = await setup();
  assert.equal((await s.upload()).status, 200);
  s.g.purchases.set("tok-1", purchase("ACTIVE", { ack: "PENDING" }));
  assert.equal((await s.rtdn(s.sub(4))).status, 200);
  assert.deepEqual(s.g.acks, ["tok-1"]);
  const c = await s.customer();
  assert.equal(c.entitlements.pro.active, true);
  assert.equal(c.subscriptions["tok-1"].environment, "Sandbox");

  s.g.purchases.set("tok-1", purchase("ACTIVE")); // renewal, already acknowledged
  await s.rtdn(s.sub(2));
  assert.equal(s.g.acks.length, 1);
  assert.equal(s.g.tokenCalls(), 1); // OAuth token cached
});

test("grace keeps access, account hold removes it, cancel keeps access until expiry", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", purchase("IN_GRACE_PERIOD", { expiry: Date.now() + 3 * DAY }));
  await s.rtdn(s.sub(6));
  let c = await s.customer();
  assert.equal(c.subscriptions["tok-1"].status, "grace");
  assert.equal(c.entitlements.pro.active, true);

  s.g.purchases.set("tok-1", purchase("ON_HOLD", { expiry: Date.now() - DAY }));
  await s.rtdn(s.sub(5));
  assert.equal((await s.customer()).entitlements.pro.active, false);

  s.g.purchases.set("tok-1", purchase("CANCELED", { autoRenew: false }));
  await s.rtdn(s.sub(3));
  c = await s.customer();
  assert.equal(c.subscriptions["tok-1"].status, "cancelled");
  assert.equal(c.entitlements.pro.active, true);
});

test("void: revoked only when Google says access ended; a refunded renewal keeps access; revocation sticks", async () => {
  const s = await setup();
  await s.upload();
  const voided = (token: string) => ({ voidedPurchaseNotification: { purchaseToken: token, orderId: "GPA.1", productType: 1, refundType: 1 } });
  s.g.purchases.set("tok-1", purchase("ACTIVE"));
  await s.rtdn(s.sub(4));
  await s.rtdn(voided("tok-1")); // Google still ACTIVE: e.g. one renewal refunded, not revoked
  assert.equal((await s.customer()).entitlements.pro.active, true);

  s.g.purchases.set("tok-1", purchase("EXPIRED", { expiry: Date.now() - 1000 }));
  await s.rtdn(voided("tok-1"));
  assert.equal((await s.customer()).subscriptions["tok-1"].status, "revoked");
  s.g.purchases.set("tok-1", purchase("ACTIVE"));
  await s.rtdn(s.sub(2)); // a later refetch never clears a revocation
  assert.equal((await s.customer()).entitlements.pro.active, false);
});

test("void during account hold does not lock out a user who later recovers payment", async () => {
  const s = await setup();
  await s.upload();
  const voided = { voidedPurchaseNotification: { purchaseToken: "tok-1", orderId: "GPA.1", productType: 1, refundType: 1 } };
  s.g.purchases.set("tok-1", purchase("ON_HOLD", { expiry: Date.now() - DAY }));
  await s.rtdn(voided);
  s.g.purchases.set("tok-1", purchase("ACTIVE", { expiry: Date.now() - 1000 })); // active, expiry just lapsed
  await s.rtdn(voided);
  s.g.purchases.set("tok-1", purchase("ACTIVE")); // RECOVERED
  await s.rtdn(s.sub(1));
  assert.equal((await s.customer()).entitlements.pro.active, true);
});

test("reconcile: budget goes to live rows first, not to terminally expired ones", async () => {
  const s = await setup({ budget: 1 });
  await s.upload();
  for (let i = 0; i < 3; i++) {
    s.g.purchases.set(`dead${i}`, purchase("EXPIRED", { expiry: Date.now() - DAY }));
    await s.rtdn(s.sub(13, `dead${i}`));
  }
  s.g.purchases.set("live", purchase("ACTIVE", { expiry: Date.now() + 3_600_000 }));
  await s.rtdn(s.sub(4, "live"));
  s.advance(2 * 3_600_000);
  s.g.purchases.set("live", purchase("ACTIVE", { expiry: Date.now() + 30 * DAY }));
  s.g.fetched.length = 0;
  const r = await s.reconcile();
  assert.deepEqual(s.g.fetched, ["live"]);
  assert.equal(r.recovered, 1);
});

test("reconcile: grace-period expiry extensions are refreshed but not counted as recoveries", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", purchase("IN_GRACE_PERIOD", { expiry: Date.now() + 3_600_000 }));
  await s.rtdn(s.sub(6));
  s.g.purchases.set("tok-1", purchase("IN_GRACE_PERIOD", { expiry: Date.now() + 2 * 3_600_000 }));
  const r = await s.reconcile();
  assert.deepEqual([r.refreshed, r.recovered], [1, 0]);
});

test("import: Google purchase token refetched; user id applied only when Google has none", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("imp-1", purchase("ACTIVE", { user: "" }));
  s.g.purchases.set("imp-2", 404);
  s.g.purchases.set("GPA.1234-5678", 400);
  const r = await s.call("POST", "/v1/import", s.keys.secret, { items: [{ store: "google_play", id: "imp-1", app_user_id: "rc-user" }, { store: "google_play", id: "imp-2" }, { store: "google_play", id: "GPA.1234-5678" }] });
  assert.deepEqual(r.body.results.map((x: any) => x.result), ["imported", "not_found", "invalid_id"]);
  assert.equal((await s.call("GET", "/v1/customers/rc-user", s.keys.public)).body.entitlements.pro.active, true);
});

test("account hold: the customer API carries a Play link to fix the payment", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", purchase("ON_HOLD", { expiry: Date.now() - DAY }));
  await s.rtdn(s.sub(5));
  const sub = (await s.customer()).subscriptions["tok-1"];
  assert.deepEqual(sub.price, { amount: 1.99, currency: "EUR" }); // Money: units + nanos
  const b = sub.billing_issue;
  assert.match(b.manage_url, /^https:\/\/play\.google\.com\/store\/account\/subscriptions\?sku=.+&package=com\./);
});

test("reconcile: a missed RENEWED is recovered (user keeps what they paid for)", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", purchase("ACTIVE", { expiry: Date.now() + 3_600_000 }));
  await s.rtdn(s.sub(4));
  s.advance(2 * 3_600_000); // expiry passed; Google renewed but the RENEWED message was lost
  s.g.purchases.set("tok-1", purchase("ACTIVE", { expiry: Date.now() + 30 * DAY }));
  assert.equal((await s.customer()).entitlements.pro.active, false);
  const r = await s.reconcile();
  assert.deepEqual([r.recovered, r.complete, r.error], [1, true, null]);
  assert.equal((await s.customer()).entitlements.pro.active, true);
  assert.equal((await s.reconcile()).recovered, 0); // nothing changed the second time
});

test("reconcile: voided list refetches only tokens we track, pages through, keeps cursor on error", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", purchase("ACTIVE", { expiry: Date.now() + 30 * DAY }));
  await s.rtdn(s.sub(4));
  s.g.purchases.set("tok-1", purchase("EXPIRED", { expiry: Date.now() - 1000 }));
  s.g.voids.push("one-time-x", "unknown-y", "tok-1");
  s.g.fetched.length = 0;
  const r = await s.reconcile();
  assert.equal(r.voids_seen, 3);
  assert.deepEqual(s.g.fetched, ["tok-1"]);
  assert.equal(s.g.voidedQueries.length, 2); // two pages
  assert.equal((await s.customer()).subscriptions["tok-1"].status, "revoked");
  const firstStart = Number(s.g.voidedQueries[0].get("startTime"));
  const firstEnd = Number(s.g.voidedQueries[0].get("endTime"));
  assert.ok(firstEnd - firstStart < 30 * DAY); // Google keeps 30 days

  s.advance(DAY);
  s.g.failVoided(503);
  const bad = await s.reconcile();
  assert.equal(bad.complete, false);
  assert.match(bad.error, /503/);
  s.g.failVoided(200);
  s.g.voidedQueries.length = 0;
  await s.reconcile();
  assert.equal(Number(s.g.voidedQueries[0].get("startTime")), firstEnd - DAY); // cursor kept, 1 day overlap
});

test("reconcile: budget rotates through due rows, oldest refetch first", async () => {
  const s = await setup({ budget: 1 });
  await s.upload();
  for (const t of ["a", "b"]) {
    s.g.purchases.set(t, purchase("ACTIVE", { expiry: Date.now() + 3_600_000 }));
    await s.rtdn(s.sub(4, t));
    s.advance(1000);
  }
  s.g.fetched.length = 0;
  await s.reconcile();
  s.advance(1000);
  await s.reconcile();
  assert.deepEqual(s.g.fetched, ["a", "b"]);
});

test("upgrade: the linked old token stops granting access", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("old", purchase("ACTIVE"));
  await s.rtdn(s.sub(4, "old"));
  s.g.purchases.set("new", purchase("ACTIVE", { linked: "old" }));
  await s.rtdn(s.sub(4, "new"));
  let c = await s.customer();
  assert.equal(c.subscriptions.old.active, false);
  assert.equal(c.subscriptions.old.status, "replaced");
  assert.equal(c.entitlements.pro.active, true);
  // Hourly refresh: Google still reports the old token with a future expiry; it must stay replaced.
  s.g.fetched.length = 0;
  await s.reconcile();
  assert.ok(!s.g.fetched.includes("old"));
  await s.rtdn(s.sub(2, "old")); // even a direct notification for the old token
  c = await s.customer();
  assert.equal(c.subscriptions.old.active, false);
});

test("retry semantics: Google 5xx → 500 then the redelivery succeeds; 410 → 200", async () => {
  const s = await setup();
  await s.upload();
  s.g.purchases.set("tok-1", 503);
  assert.equal((await s.rtdn(s.sub(4), { id: "same" })).status, 500);
  s.g.purchases.set("tok-1", purchase("ACTIVE"));
  assert.equal((await s.rtdn(s.sub(4), { id: "same" })).status, 200);
  assert.equal((await s.customer()).entitlements.pro.active, true);
  assert.deepEqual(await (await s.rtdn(s.sub(4), { id: "same" })).json(), { ok: true, duplicate: true });

  s.g.purchases.set("gone", 410);
  assert.equal((await s.rtdn(s.sub(4, "gone"))).status, 200);
});

test("never lifetime by accident; no acknowledge for an expired purchase", async () => {
  const s = await setup();
  await s.upload();
  const p = purchase("ACTIVE");
  delete (p.lineItems[0] as Record<string, unknown>).expiryTime;
  s.g.purchases.set("tok-1", p);
  await s.rtdn(s.sub(4));
  assert.equal((await s.customer()).entitlements.pro.active, false);

  s.g.purchases.set("tok-2", purchase("EXPIRED", { ack: "PENDING", expiry: Date.now() - DAY }));
  assert.equal((await s.rtdn(s.sub(13, "tok-2"))).status, 200);
  assert.deepEqual(s.g.acks, []);
  assert.equal((await s.customer()).subscriptions["tok-2"].status, "expired");
});

test("push auth and permanent rejects", async () => {
  const s = await setup();
  assert.equal((await s.rtdn(s.sub(4), { path: () => `/v1/google/${s.appId}/notifications?token=x` })).status, 401); // no creds yet
  await s.upload();
  const bad = () => `/v1/google/${s.appId}/notifications?token=wrong`;
  assert.equal((await s.rtdn(s.sub(4), { path: bad })).status, 401);
  const other = await s.rtdn({ packageName: "com.other", ...s.sub(4) });
  assert.equal(other.status, 200);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 0);
  assert.equal((await s.rtdn({ testNotification: { version: "1.0" } })).status, 200);
});

test("credentials: refused without a key, never echoed, bound to their app", async () => {
  const noKey = await setup({ withKey: false });
  assert.equal((await noKey.upload()).status, 503);

  const s = await setup();
  assert.equal((await s.call("PUT", "/v1/credentials/google_play", s.keys.secret, { type: "service_account" })).status, 400);
  await s.upload();
  const info = await s.call("GET", "/v1/app", s.keys.secret);
  assert.ok(!JSON.stringify(info.body).includes("PRIVATE KEY"));
  assert.equal(info.body.credentials[0].label, SA.client_email);
  const stored = s.raw.prepare("SELECT ciphertext FROM store_credentials").get() as { ciphertext: string };
  assert.ok(!stored.ciphertext.includes("PRIVATE"));

  // AAD: the same ciphertext moved to another app does not decrypt.
  const v = (await createVault(randomBytes(32).toString("base64url")))!;
  const sealed = await v.encrypt("secret", "app_a|google_play");
  assert.equal(await v.decrypt(sealed, "app_a|google_play"), "secret");
  await assert.rejects(v.decrypt(sealed, "app_b|google_play"));
});

// purchases.products shape: integer states, purchaseTimeMillis string, purchaseType 0 = license tester.
const oneTime = (o: { state?: number; ack?: number } = {}) => ({
  kind: "androidpublisher#productPurchase", purchaseTimeMillis: String(Date.now()), purchaseState: o.state ?? 0,
  consumptionState: 0, acknowledgementState: o.ack ?? 0, purchaseType: 0, obfuscatedExternalAccountId: "user-1", orderId: "GPA.1",
});
const once = (type: number, token = "otp-1") => ({ oneTimeProductNotification: { version: "1.0", notificationType: type, purchaseToken: token, sku: "pro_lifetime" } });

test("one-time product: purchase grants lifetime access, ack once; pending gives nothing", async () => {
  const s = await setup();
  await s.upload();
  await s.call("PUT", "/v1/products/google_play/pro_lifetime", s.keys.secret, { entitlements: ["pro"] });
  s.g.products.set("otp-2", oneTime({ state: 2 }));
  assert.equal((await s.rtdn(once(1, "otp-2"))).status, 200);
  assert.equal((await s.customer()).entitlements.pro, undefined);
  assert.equal((s.raw.prepare("SELECT processed FROM events ORDER BY received_at DESC LIMIT 1").get() as any).processed, 1);

  s.g.products.set("otp-1", oneTime());
  assert.equal((await s.rtdn(once(1))).status, 200);
  assert.deepEqual(s.g.productAcks, ["otp-1"]);
  const c = await s.customer();
  assert.equal(c.entitlements.pro.active, true);
  assert.equal(c.entitlements.pro.expires_at, null);
  assert.equal(c.subscriptions["otp-1"].environment, "Sandbox");
  s.g.products.set("otp-1", oneTime({ ack: 1 }));
  await s.rtdn(once(1));
  assert.equal(s.g.productAcks.length, 1);
  assert.equal(s.g.fetched.length, 0); // never on subscriptionsv2
});

test("one-time product: refund via RTDN revokes; unknown token is a no-op", async () => {
  const s = await setup();
  await s.upload();
  await s.call("PUT", "/v1/products/google_play/pro_lifetime", s.keys.secret, { entitlements: ["pro"] });
  s.g.products.set("otp-1", oneTime());
  await s.rtdn(once(1));
  assert.equal((await s.rtdn({ voidedPurchaseNotification: { purchaseToken: "nope", orderId: "x", productType: 2, refundType: 1 } })).status, 200);
  assert.equal((await s.customer()).entitlements.pro.active, true);
  s.g.products.delete("otp-1"); // a refunded purchase is not refetched
  assert.equal((await s.rtdn({ voidedPurchaseNotification: { purchaseToken: "otp-1", orderId: "GPA.1", productType: 2, refundType: 1 } })).status, 200);
  assert.equal((await s.customer()).entitlements.pro?.active ?? false, false);
  const life = (s.raw.prepare("SELECT type FROM subscription_events WHERE original_tx_id = 'otp-1' ORDER BY id").all() as any[]).map((r) => r.type);
  assert.deepEqual(life.slice(-1), ["REFUND"]);
});

test("one-time product: reconcile revokes voided tokens without subscriptionsv2", async () => {
  const s = await setup();
  await s.upload();
  s.g.products.set("otp-1", oneTime());
  await s.rtdn(once(1));
  s.g.voids.push("otp-1");
  const r = await s.reconcile();
  assert.equal(r.recovered, 1);
  assert.equal(s.g.fetched.includes("otp-1"), false);
  assert.ok((s.raw.prepare("SELECT revoked_at FROM subscriptions WHERE original_tx_id = 'otp-1'").get() as any).revoked_at);
});

test("sdk purchase (Google): pk_ links a token Google confirms; unknown/garbage tokens and other customers are refused", async () => {
  const s = await setup();
  await s.upload();
  const tok = "sdk-token-0123456789abcdef";
  s.g.purchases.set(tok, purchase("ACTIVE", { user: "" }));
  const post = (user: string, token: string, extra = {}) => s.call("POST", "/v1/purchases", s.keys.public, { store: "google_play", app_user_id: user, purchase_token: token, ...extra });
  const r = await post("user-9", tok);
  assert.deepEqual([r.status, r.body.result, r.body.entitlements.pro.active], [200, "linked", true]);
  assert.equal((await s.call("PATCH", "/v1/app", s.keys.secret, { transfer_policy: "keep" })).status, 200);
  assert.equal((await post("friend", tok)).status, 409); // policy keep: the owner never loses it
  s.g.purchases.set("missing-token-0123456789ab", 404);
  assert.equal((await post("user-9", "missing-token-0123456789ab")).status, 404);
  assert.equal((await post("user-9", "short")).status, 400); // format guard: costs no request to Google
  assert.equal((await post("user-9", tok, { kind: "product" })).status, 400); // product_id required
});
