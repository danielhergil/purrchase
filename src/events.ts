// Subscription state changes → customer-facing events (webhooks) and billing-issue history.
// Pure transition logic; the SQL it produces runs in the same batch as the state change (transactional outbox).
import type { SubscriptionRow } from "./apple.ts";
import type { Db, Stmt } from "./db.ts";

export type Snap = SubscriptionRow & { replaced_at?: number | null };
export type Store = "app_store" | "google_play";
export type Source = "push" | "reconcile" | "sweep" | "import" | "sdk";

const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
export const price = (s: { price_milli: number | null; currency: string | null }) =>
  s.price_milli === null || !s.currency ? null : { amount: s.price_milli / 1000, currency: s.currency };
export const issue = (s: Snap) => s.status === "grace" || s.status === "billing_retry";
/** Moment access ends; Infinity for lifetime purchases. */
export const deadline = (s: Snap) => (s.expires_at === null ? Infinity : Math.max(s.expires_at, s.grace_expires_at ?? 0));
export const access = (s: Snap | null, now: number) => !!s && !s.revoked_at && !s.replaced_at && deadline(s) > now;

const DAY = 86_400_000;
// Standard store periods, in days. ±8.5%: months are 28–31 days; anything else (sandbox's minutes, a grace gap) is unknown.
const PERIODS: [string, number, number][] = [["P1W", 7, 12 / 52], ["P1M", 30.44, 1], ["P2M", 60.88, 2], ["P3M", 91.31, 3], ["P6M", 182.62, 6], ["P1Y", 365.25, 12]];
export const snapPeriod = (ms: number) => PERIODS.find(([, d]) => Math.abs(ms / DAY - d) <= Math.max(0.6, d * 0.085))?.[0] ?? null;
/** Months one period covers (P1W ≈ 0.23); null if unknown. */
export const periodMonths = (p: string | null | undefined) => PERIODS.find(([k]) => k === p)?.[2] ?? null;

/** Fills period from a full-price renewal: the expiry moved by exactly one period (same product, no billing issue
 *  either side: grace extends expiry by days that aren't a period). Used for Google, which never states it. */
export function withPeriod(b: Snap | null, s: SubscriptionRow): SubscriptionRow {
  // Known period stays (a resumed pause or a late refetch spans more than one period).
  if (s.period || !b || b.period || b.status === "paused" || s.offer !== "base" || b.product_id !== s.product_id || issue(b) || issue(s)
    || b.expires_at === null || s.expires_at === null || s.expires_at <= b.expires_at) return s;
  return { ...s, period: snapPeriod(s.expires_at - b.expires_at) };
}

/** The row exactly as upsertSubscription (+ the Google revoke step) leaves it. */
export function merge(b: Snap | null, s: SubscriptionRow, store: Store, revoked: boolean, now: number): Snap {
  return {
    ...s,
    app_user_id: b?.app_user_id ?? s.app_user_id ?? null, // first link wins (see upsertSubscription)
    revoked_at: store === "google_play" ? (b?.revoked_at ?? s.revoked_at ?? (revoked ? now : null)) : s.revoked_at,
    replaced_at: b?.replaced_at ?? null,
    price_milli: s.price_milli ?? b?.price_milli ?? null,
    currency: s.price_milli === null ? (b?.currency ?? null) : s.currency,
    started_at: Math.min(s.started_at ?? Infinity, b?.started_at ?? Infinity) === Infinity ? null : Math.min(s.started_at ?? Infinity, b?.started_at ?? Infinity),
    period: s.period ?? (b && b.product_id === s.product_id ? b.period ?? null : null), // a plan change resets it
    offer: s.offer ?? b?.offer ?? null,
  };
}

/** Event types for one applied change. Names follow RevenueCat's where the meaning matches. */
export function transitions(b: Snap | null, a: Snap, now: number, linked = false): string[] {
  if (b && a.signed_date < b.signed_date) return []; // the upsert ignores it too
  if (!b) return [a.revoked_at ? "REFUND" : linked ? "PRODUCT_CHANGE" : "INITIAL_PURCHASE", ...(issue(a) ? ["BILLING_ISSUE"] : [])];
  if (a.revoked_at && !b.revoked_at) return ["REFUND"];
  const out: string[] = [];
  if (!a.revoked_at && b.revoked_at) out.push("REFUND_REVERSED");
  if (a.product_id !== b.product_id) out.push("PRODUCT_CHANGE");
  else if ((a.expires_at ?? Infinity) > (b.expires_at ?? Infinity) && !issue(a)) out.push("RENEWAL"); // grace extensions aren't renewals
  if (issue(a) && !issue(b)) out.push("BILLING_ISSUE");
  if (b.auto_renew === 1 && a.auto_renew === 0) out.push("CANCELLATION");
  if (b.auto_renew === 0 && a.auto_renew === 1) out.push("UNCANCELLATION");
  if (a.status === "paused" && b.status !== "paused") out.push("SUBSCRIPTION_PAUSED");
  if (access(b, now) && !access(a, now)) out.push("EXPIRATION");
  return out;
}

/** End of a failed-charge episode: recovered only if a charge went through (the period advanced), lost otherwise
 *  (cancelling during grace maps to "active" on Google but is not a payment). */
export const billingOutcome = (b: Snap | null, a: Snap) =>
  b && issue(b) && !issue(a) && a.signed_date >= b.signed_date
    ? (!a.revoked_at && (a.expires_at ?? Infinity) > (b.expires_at ?? Infinity) ? "recovered" : "lost")
    : null;

export const eventId = (store: string, purchase: string, type: string, at: number) => `${store}:${purchase}:${type}:${at}`;
// The sweep and a notification can both see the same lapse: same id, delivered once.
export const expirationId = (store: string, s: Snap) => eventId(store, s.original_tx_id, "EXPIRATION", deadline(s));

export function payload(id: string, type: string, appId: string, store: string, s: Snap, source: Source, at: number) {
  return JSON.stringify({
    id, type, created_at: iso(at), app_id: appId, source, store, app_user_id: s.app_user_id,
    subscription: {
      id: s.original_tx_id, product_id: s.product_id, status: s.status, expires_at: iso(s.expires_at), grace_expires_at: iso(s.grace_expires_at),
      auto_renew: s.auto_renew === null ? null : s.auto_renew === 1, revoked_at: iso(s.revoked_at), environment: s.environment,
      price: price(s),
    },
  });
}

/** Outbox row, written only if the app has a webhook (no URL: nothing piles up, no flood when one is added later). */
export const outbox = (db: Db, appId: string, id: string, type: string, body: string, at: number) =>
  db.prepare(`INSERT OR IGNORE INTO webhook_events (app_id, id, type, payload, created_at, next_attempt_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM apps WHERE id = ? AND webhook_url IS NOT NULL)`)
    .bind(appId, id, type, body, at, at, appId);

/** Lifecycle history for the charts, for every app. INITIAL_PURCHASE is dated at the real start, so an import or a
 *  first reconcile doesn't pile every old customer on today. */
export const lifecycle = (db: Db, appId: string, store: string, s: Snap, id: string, type: string, at: number, source: Source) =>
  db.prepare("INSERT OR IGNORE INTO subscription_events (app_id, id, store, original_tx_id, type, at, source) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(appId, id, store, s.original_tx_id, type, type === "INITIAL_PURCHASE" ? (s.started_at ?? at) : at, source);

export function eventSteps(db: Db, appId: string, store: Store, b: Snap | null, a: Snap, source: Source, now: number, linked = false): Stmt[] {
  const types = transitions(b, a, now, linked);
  const steps = types.flatMap((type) => {
    // Access ended because deadline(a) <= now (revocations are REFUND): same id the sweep computes from the stored row.
    const exp = type === "EXPIRATION";
    const id = exp ? expirationId(store, a) : eventId(store, a.original_tx_id, type, a.signed_date);
    return [outbox(db, appId, id, type, payload(id, type, appId, store, a, source, now), now),
      lifecycle(db, appId, store, a, id, type, exp ? Math.min(deadline(a), now) : a.signed_date, source)];
  });
  // Billing history is recorded with or without a webhook: the recovery metrics need it.
  const outcome = billingOutcome(b, a);
  if (outcome) {
    // Recovered: what was charged. Lost: the price that would have been charged.
    const at = outcome === "recovered" ? a : b!;
    steps.push(db.prepare(`UPDATE billing_issues SET outcome = ?, resolved_at = ?, amount_milli = ?, currency = ?
        WHERE app_id = ? AND store = ? AND original_tx_id = ? AND resolved_at IS NULL`)
      .bind(outcome, a.signed_date, at.price_milli, at.price_milli === null ? null : at.currency, appId, store, a.original_tx_id));
  }
  if (types.includes("BILLING_ISSUE"))
    steps.push(db.prepare("INSERT OR IGNORE INTO billing_issues (app_id, store, original_tx_id, started_at) VALUES (?, ?, ?, ?)")
      .bind(appId, store, a.original_tx_id, a.signed_date));
  return steps;
}
