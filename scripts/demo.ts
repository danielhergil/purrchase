// Demo database with ~10 months of simulated history, for looking at the panel.
// Usage: npm run demo  → data/demo.db + data/demo-key.txt (data/ is gitignored), then serves it on :8090.
// Invented data only: deterministic random, no store is called.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { computeMetrics } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb, start } from "../src/node.ts";

const DB = "data/demo.db", KEY = "data/demo-key.txt";
mkdirSync("data", { recursive: true });
for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) rmSync(f, { force: true });
const raw = openDb(DB);
migrate(raw);

const DAY = 86_400_000, H = 3_600_000, now = Date.now();
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)];

const sk = `sk_${randomBytes(24).toString("base64url")}`;
const created = now - 300 * DAY;
raw.exec(`INSERT INTO apps (id, name, apple_bundle_id, google_package_name, created_at, renewal_margin_hours)
  VALUES ('app_demo', 'Recetas Gatunas', 'com.recetas.gatunas', 'com.recetas.gatunas', ${created}, 6)`);
raw.prepare("INSERT INTO api_keys VALUES (?, 'app_demo', 'sk', ?)").run(createHash("sha256").update(sk).digest("hex"), created);
for (const store of ["app_store", "google_play"]) for (const p of ["pro_mensual", "pro_anual"]) raw.prepare("INSERT INTO products VALUES ('app_demo', ?, ?, 'pro')").run(store, p);

const PLANS = { pro_mensual: { days: 30.44, period: "P1M", price: { EUR: 4990, USD: 5990 } }, pro_anual: { days: 365.25, period: "P1Y", price: { EUR: 39990, USD: 44990 } } };
const NAMES = ["ana", "bea", "carlos", "diego", "elena", "fran", "gloria", "hugo", "ines", "javi", "lucia", "mario", "nuria", "oscar", "paula", "rosa", "sergio", "vera", "zoe"];
const sub = raw.prepare(`INSERT INTO subscriptions (app_id, store, original_tx_id, app_user_id, product_id, status, expires_at, grace_expires_at, auto_renew,
  revoked_at, environment, signed_date, price_milli, currency, started_at, period, offer) VALUES ('app_demo', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Production', ?, ?, ?, ?, ?, ?)`);
const ev = raw.prepare("INSERT OR IGNORE INTO subscription_events (app_id, id, store, original_tx_id, type, at, source) VALUES ('app_demo', ?, ?, ?, ?, ?, 'push')");
const bi = raw.prepare("INSERT INTO billing_issues (app_id, store, original_tx_id, started_at, resolved_at, outcome, amount_milli, currency) VALUES ('app_demo', ?, ?, ?, ?, ?, ?, ?)");
const spans: { store: string; start: number; end: number }[] = [];

// Growing app: more sign-ups lately. Each purchase renews until it churns.
for (let i = 0; i < 420; i++) {
  const start = now - Math.floor(Math.pow(rnd(), 0.7) * 295 * DAY) - Math.floor(rnd() * DAY);
  const store = rnd() < 0.62 ? "app_store" : "google_play";
  const product = rnd() < 0.72 ? "pro_mensual" : "pro_anual";
  const plan = PLANS[product as keyof typeof PLANS];
  const currency = rnd() < 0.78 ? "EUR" : "USD";
  const price = plan.price[currency as "EUR"];
  const id = store === "app_store" ? String(2_000_000_000_000_000 + i) : `tok_${i}_${randomBytes(6).toString("base64url")}`;
  const user = `usr_${pick(NAMES)}_${i}`;
  const e = (type: string, at: number) => ev.run(`${store}:${id}:${type}:${at}`, store, id, type, at);

  const trial = rnd() < 0.35;
  let t = start, expires = start + (trial ? 7 * DAY : plan.days * DAY);
  e("INITIAL_PURCHASE", start);
  let state: "active" | "cancelled" | "expired" | "grace" | "billing_retry" | "revoked" = "active";
  let offer = trial ? "free_trial" : "base";
  if (trial && rnd() < 0.4 && expires < now) { state = "expired"; e("CANCELLATION", start + 2 * DAY); e("EXPIRATION", expires); }
  while (state === "active" && expires < now) {
    const r = rnd();
    if (r < (product === "pro_mensual" ? 0.07 : 0.2)) { // cancels before this renewal
      state = "expired"; e("CANCELLATION", expires - 3 * DAY); e("EXPIRATION", expires);
    } else if (r < 0.1) { // failed charge: recovered or lost
      e("BILLING_ISSUE", expires);
      const ok = rnd() < 0.6;
      bi.run(store, id, expires, expires + 3 * DAY, ok ? "recovered" : "lost", price, currency);
      if (ok) { t = expires; e("RENEWAL", expires + 3 * DAY); expires += plan.days * DAY; offer = "base"; }
      else { state = "expired"; e("EXPIRATION", expires + 6 * DAY); }
    } else if (r < 0.105) { state = "revoked"; e("REFUND", expires - 10 * DAY); }
    else { t = expires; e("RENEWAL", expires); expires += plan.days * DAY; offer = "base"; }
  }
  // Present-day states for the risk list and the calendar.
  let grace = null as number | null, autoRenew = state === "expired" ? 0 : 1;
  if (state === "active") {
    const x = rnd();
    if (x < 0.05) { state = "grace"; grace = now + (1 + rnd() * 5) * DAY; expires = now - rnd() * DAY; e("BILLING_ISSUE", expires); bi.run(store, id, expires, null, null, null, null); }
    else if (x < 0.15) { state = "cancelled"; autoRenew = 0; e("CANCELLATION", now - rnd() * 10 * DAY); }
  }
  const revoked = state === "revoked" ? t + DAY : null;
  sub.run(store, id, user, product, state === "cancelled" ? "active" : state, expires, grace, autoRenew, revoked, Math.min(now, t + DAY),
    price, currency, start, trial && offer === "free_trial" ? null : plan.period, offer);
  spans.push({ store, start, end: revoked ?? (state === "grace" ? grace! : expires) });
}

// A few hostile ids, to see that the panel prints them as text.
sub.run("app_store", "3000000000000001", "<img src=x onerror=alert(1)>", "pro_mensual", "active", now + 9 * DAY, null, 1, null, now - DAY, 4990, "EUR", now - 21 * DAY, "P1M", "base");

// Daily snapshots since 60 days ago (as if the cron had been running): computeMetrics over the rows as they were then,
// approximately (purchases started by that day; today's billing issues and refunds weren't there yet).
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const snap = raw.prepare("INSERT INTO daily_metrics (app_id, day, data) VALUES ('app_demo', ?, ?)");
const rows = (await sqliteDb(raw).prepare("SELECT s.*, a.google_package_name, a.renewal_margin_hours FROM subscriptions s JOIN apps a ON a.id = s.app_id").all<any>()).results;
for (let t = now - 60 * DAY; t <= now; t += DAY) {
  const then = rows.filter((r) => r.started_at === null || r.started_at <= t).map((r) => ({
    ...r,
    revoked_at: r.revoked_at !== null && r.revoked_at <= t ? r.revoked_at : null,
    status: r.status === "revoked" && (r.revoked_at === null || r.revoked_at > t) ? "active" : (r.status === "grace" || r.status === "billing_retry") && r.expires_at > t ? "active" : r.status,
    grace_expires_at: r.expires_at > t ? null : r.grace_expires_at,
  }));
  snap.run(day(t), JSON.stringify(computeMetrics(then, t)));
}

// Webhooks: mostly delivered, one failed, one retrying.
raw.prepare("UPDATE apps SET webhook_url = 'https://hooks.ejemplo.invalid/subs' WHERE id = 'app_demo'").run();
const wh = raw.prepare("INSERT INTO webhook_events (app_id, id, type, payload, created_at, attempts, next_attempt_at, delivered_at, last_error) VALUES ('app_demo', ?, ?, '{}', ?, ?, ?, ?, ?)");
["INITIAL_PURCHASE", "RENEWAL", "RENEWAL", "CANCELLATION", "BILLING_ISSUE", "EXPIRATION", "REFUND", "RENEWAL"].forEach((type, i) =>
  wh.run(`demo:${i}:${type}`, type, now - i * 3 * H, i === 5 ? 8 : i === 6 ? 2 : 1, i === 6 ? now + H : null, i === 5 || i === 6 ? null : now - i * 3 * H, i === 5 ? "HTTP 500" : i === 6 ? "timeout" : null));
// Store notifications for the last 14 days, as they would have arrived (decoded; the demo has no signatures).
const APPLE_T: Record<string, string> = { INITIAL_PURCHASE: "SUBSCRIBED", RENEWAL: "DID_RENEW", BILLING_ISSUE: "DID_FAIL_TO_RENEW", CANCELLATION: "DID_CHANGE_RENEWAL_STATUS", EXPIRATION: "EXPIRED", REFUND: "REFUND" };
const GOOGLE_N: Record<string, number> = { INITIAL_PURCHASE: 4, RENEWAL: 2, BILLING_ISSUE: 6, CANCELLATION: 3, EXPIRATION: 13 };
const se = raw.prepare("INSERT INTO events (app_id, id, store, type, payload, received_at, processed, source) VALUES ('app_demo', ?, ?, ?, ?, ?, ?, 'push')");
const recent = raw.prepare(`SELECT e.store, e.original_tx_id AS tx, e.type, e.at, s.product_id FROM subscription_events e
  JOIN subscriptions s ON s.app_id = e.app_id AND s.store = e.store AND s.original_tx_id = e.original_tx_id WHERE e.at >= ? AND e.at <= ? ORDER BY e.at`).all(now - 14 * DAY, now) as any[];
recent.forEach((r, i) => {
  const id = `${randomBytes(8).toString("hex")}-demo`;
  if (r.store === "app_store") {
    const type = APPLE_T[r.type];
    if (!type) return;
    se.run(id, r.store, type, JSON.stringify({ notificationType: type, ...(type === "DID_CHANGE_RENEWAL_STATUS" ? { subtype: "AUTO_RENEW_DISABLED" } : {}), notificationUUID: id,
      data: { bundleId: "com.recetas.gatunas", environment: "Production", transaction: { originalTransactionId: r.tx, productId: r.product_id } }, signedDate: r.at }), r.at + 2000, i === 3 ? 0 : 1);
  } else {
    const n = GOOGLE_N[r.type];
    const type = n ? `SUBSCRIPTION_${n}` : r.type === "REFUND" ? "VOIDED_PURCHASE" : undefined;
    if (!type) return;
    se.run(id, r.store, type, JSON.stringify({ version: "1.0", packageName: "com.recetas.gatunas", eventTimeMillis: String(r.at),
      ...(n ? { subscriptionNotification: { version: "1.0", notificationType: n, purchaseToken: r.tx } } : { voidedPurchaseNotification: { purchaseToken: r.tx } }) }), r.at + 2000, 1);
  }
});

raw.close();
writeFileSync(KEY, `${sk}\n`);
console.log(`Demo lista: ${DB}. Clave del panel en ${KEY} (no se sube al repositorio).`);

// Serve it (panel included: build it first with npm run build:panel). Stop with Ctrl+C.
const s = start({ dbPath: DB, port: Number(process.env.PORT ?? 8090) });
s.listening.then((p) => console.log(`Panel: http://127.0.0.1:${p}/panel/`));
