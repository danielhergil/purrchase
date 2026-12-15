// Panel charts: billing period / offer mapping, MRR, lifecycle history, daily snapshot, metric endpoints.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { appleToSubscription } from "../src/apple.ts";
import { computeMetrics, createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { periodMonths, snapPeriod, withPeriod, type Snap } from "../src/events.ts";
import { googleToSubscription } from "../src/google.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, notification } from "./helpers.ts";

const T = Date.UTC(2026, 5, 1);

test("snapPeriod: standard periods only", () => {
  const cases: [number, string | null][] = [[7, "P1W"], [28, "P1M"], [31, "P1M"], [59, "P2M"], [92, "P3M"], [181, "P6M"], [365, "P1Y"], [366, "P1Y"],
    [3, null], [14, null], [45, null], [5 / 1440, null]]; // 5 min = sandbox month
  for (const [days, want] of cases) assert.equal(snapPeriod(days * DAY), want, `${days} days`);
  assert.equal(periodMonths("P1Y"), 12);
  assert.equal(periodMonths(null), null);
});

test("Apple: period only from a full-price period; offer and start date", () => {
  const n = (tx: object) => ({ notificationType: "DID_RENEW", signedDate: T, data: { status: 1, environment: "Production",
    transactionInfo: { originalTransactionId: "1", productId: "m", type: "Auto-Renewable Subscription", purchaseDate: T, expiresDate: T + 30 * DAY, originalPurchaseDate: T - 90 * DAY, ...tx } } });
  const base = appleToSubscription(n({}))!;
  assert.deepEqual([base.period, base.offer, base.started_at], ["P1M", "base", T - 90 * DAY]);
  const trial = appleToSubscription(n({ offerType: 1, offerDiscountType: "FREE_TRIAL", expiresDate: T + 7 * DAY }))!;
  assert.deepEqual([trial.period, trial.offer], [null, "free_trial"]); // 7-day trial on a monthly plan is not "weekly"
  const promo = appleToSubscription(n({ offerType: 2, offerDiscountType: "PAY_AS_YOU_GO" }))!;
  assert.deepEqual([promo.period, promo.offer], [null, "discount"]);
  const lifetime = appleToSubscription(n({ type: "Non-Consumable", expiresDate: undefined }))!;
  assert.equal(lifetime.period, null);
});

test("Google: offer phase, start time, period on a fresh full-price purchase and from renewals", () => {
  const p = (o: object, item: object = {}) => ({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", startTime: new Date(T).toISOString(),
    lineItems: [{ productId: "m", expiryTime: new Date(T + 30 * DAY).toISOString(), autoRenewingPlan: { autoRenewEnabled: true }, offerPhase: { basePrice: {} }, ...item }], ...o });
  const fresh = googleToSubscription(p({}), "tok", T + 60_000)!;
  assert.deepEqual([fresh.period, fresh.offer, fresh.started_at], ["P1M", "base", T]);
  // Fetched later (an import): expiry − start may span several periods → unknown.
  assert.equal(googleToSubscription(p({}), "tok", T + 10 * DAY)!.period, null);
  const trial = googleToSubscription(p({}, { offerPhase: { freeTrial: {} }, expiryTime: new Date(T + 7 * DAY).toISOString() }), "tok", T + 60_000)!;
  assert.deepEqual([trial.period, trial.offer], [null, "free_trial"]);
  assert.equal(googleToSubscription(p({}, { offerPhase: undefined }), "tok", T)!.offer, null);

  // Renewal delta: the trial ended and the first full charge moved expiry by one period.
  const b = { ...trial, signed_date: T, replaced_at: null } as Snap;
  const renewed = googleToSubscription(p({}, { expiryTime: new Date(T + 7 * DAY + 365 * DAY).toISOString() }), "tok", T + 8 * DAY)!;
  assert.equal(withPeriod(b, renewed).period, "P1Y");
  assert.equal(withPeriod({ ...b, status: "grace" }, renewed).period, null, "grace gaps are not periods");
  assert.equal(withPeriod({ ...b, product_id: "other" }, renewed).period, null, "plan change");
  // Monthly plan resumed after a 1-month pause: expiry moves ~61 days, but the plan is still monthly.
  const twoMonths = { ...renewed, period: null, expires_at: b.expires_at! + 61 * DAY };
  assert.equal(withPeriod({ ...b, period: "P1M", offer: "base" }, twoMonths).period, null, "known period kept (upsert coalesces)");
  assert.equal(withPeriod({ ...b, status: "paused", offer: "base" }, twoMonths).period, null, "resumed from pause");
});

test("MRR: paid, Production, known period; per store and currency", () => {
  const row = (o: object) => ({ original_tx_id: "x", app_user_id: null, product_id: "m", status: "active", expires_at: T + 10 * DAY, grace_expires_at: null,
    auto_renew: 1, revoked_at: null, environment: "Production", signed_date: T, price_milli: 12000, currency: "EUR", store: "app_store",
    replaced_at: null, google_package_name: null, renewal_margin_hours: 0, period: "P1M", offer: "base", started_at: T, ...o }) as any;
  const m = computeMetrics([
    row({}), // 12
    row({ period: "P1Y" }), // 1
    row({ store: "google_play", currency: "USD", period: "P1W", price_milli: 3000 }), // 3 * 52/12 = 13
    row({ auto_renew: 0 }), // cancelled, still paid until expiry: 12
    row({ offer: "free_trial" }), // trial: not revenue
    row({ environment: "Sandbox" }),
    row({ status: "grace", grace_expires_at: T + 20 * DAY }), // unpaid
    row({ expires_at: T - DAY }), // expired
    row({ expires_at: T - 3_600_000, renewal_margin_hours: 6 }), // in the unpaid margin
    row({ period: null }), // unknown period: counted, not guessed
    row({ auto_renew: null, period: null, expires_at: null }), // lifetime: not recurring
  ], T);
  assert.deepEqual(m.mrr, { app_store: { EUR: 25 }, google_play: { USD: 13 } });
  assert.deepEqual([m.trials, m.no_period, m.active], [1, 1, 10]);
  // At risk: the grace row and the margin row; a cancellation ending in 3 days too, one ending in 20 days not.
  assert.equal(m.at_risk, 2);
  const c = computeMetrics([row({ app_user_id: "u", auto_renew: 0, expires_at: T + 3 * DAY }), row({ app_user_id: "u", auto_renew: 0, expires_at: T + 20 * DAY }), row({})], T);
  assert.deepEqual([c.at_risk, c.no_user], [1, 1]);
});

async function setup(webhook: boolean) {
  const raw = openDb(":memory:");
  migrate(raw);
  const hash = (k: string) => createHash("sha256").update(k).digest("hex");
  raw.exec(`INSERT INTO apps (id, name, apple_bundle_id, created_at) VALUES ('app1', 'Demo', 'com.example.app', 0), ('app2', 'Other', 'com.other', 0);
    INSERT INTO api_keys VALUES ('${hash("sk_test")}', 'app1', 'sk', 0), ('${hash("sk_other")}', 'app2', 'sk', 0);`);
  if (webhook) raw.exec("UPDATE apps SET webhook_url = 'https://hooks.example.com' WHERE id = 'app1'");
  let clock = Date.now();
  const app = createApp({ db: sqliteDb(raw), apple: anchor, credentialsKey: randomBytes(32).toString("base64url"),
    fetch: (async () => new Response("", { status: 200 })) as typeof fetch, now: () => clock });
  const get = async (path: string, key = "sk_test") => (await (await app.request(path, { headers: { authorization: `Bearer ${key}` } })).json()) as any;
  const post = async (p: string) => {
    assert.equal((await app.request("/v1/apple/app1/notifications", { method: "POST", body: JSON.stringify({ signedPayload: p }) })).status, 200);
    await app.idle();
  };
  return { raw, app, get, post, advance: (ms: number) => (clock += ms), now: () => clock };
}

test("lifecycle is recorded without a webhook; the sweep adds EXPIRATION once; purchase dated at its real start", async () => {
  const s = await setup(false);
  const started = s.now() - 40 * DAY;
  await s.post(notification("SUBSCRIBED", { status: 1, tx: { originalPurchaseDate: started, expiresDate: s.now() + DAY } }));
  s.advance(2 * DAY);
  await s.app.reconcileAll();
  await s.app.reconcileAll();
  const rows = s.raw.prepare("SELECT type, at FROM subscription_events ORDER BY at").all() as any[];
  assert.deepEqual(rows.map((r) => r.type), ["INITIAL_PURCHASE", "EXPIRATION"]);
  assert.equal(rows[0].at, started);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM webhook_events").get() as any).n, 0, "no webhook: no outbox");

  const h = await s.get("/v1/customers/user-1/history");
  assert.deepEqual(h.history.map((e: any) => e.type), ["INITIAL_PURCHASE", "EXPIRATION"]);
  assert.deepEqual((await s.get("/v1/customers/user-1/history", "sk_other")).history, [], "scoped to the key's app");
});

test("daily snapshot: one row per UTC day; endpoints scoped to the app", async () => {
  const s = await setup(true);
  await s.post(notification("SUBSCRIBED", { status: 1 }));
  await s.app.reconcileAll();
  await s.app.reconcileAll();
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM daily_metrics WHERE app_id = 'app1'").get() as any).n, 1);
  const daily = await s.get("/v1/metrics/daily");
  assert.equal(daily.days.length, 1);
  assert.equal(daily.days[0].active, 1);

  const subs = await s.get("/v1/metrics/subscriptions");
  assert.equal(subs.rows.length, 1);
  assert.equal(subs.rows[0].status, "active");
  assert.equal(subs.truncated, false);
  assert.equal(typeof subs.now, "number");
  assert.deepEqual((await s.get("/v1/metrics/subscriptions", "sk_other")).rows, []);

  // Billing: daily series and previous window are present (empty here), store events filter by days.
  const billing = await s.get("/v1/metrics/billing?days=30");
  assert.deepEqual([billing.daily, billing.previous.started], [[], 0]);
  assert.equal((await s.get("/v1/events?days=1")).events.length, 1);
  s.advance(3 * DAY);
  assert.equal((await s.get("/v1/events?days=1")).events.length, 0);
  assert.equal((await (await s.app.request("/v1/events?days=x", { headers: { authorization: "Bearer sk_test" } })).status), 400);
  s.advance(-3 * DAY);

  const act = await s.get("/v1/metrics/activity?environment=Sandbox");
  assert.deepEqual(act.rows.map((r: any) => [r.type, r.n]), [["INITIAL_PURCHASE", 1]]);
  assert.deepEqual((await s.get("/v1/metrics/activity")).rows, [], "Production by default");
  assert.deepEqual((await s.get("/v1/metrics/activity?environment=Sandbox", "sk_other")).rows, []);
});
