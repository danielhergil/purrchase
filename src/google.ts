// Google Play: service-account OAuth, subscriptionsv2 lookup, acknowledgement, and mapping to a subscription row.
// RTDN messages carry no state, only "this token changed": every message refetches from Google.
// crypto.subtle only (no node:crypto) so it behaves the same in workerd and Node.
import { snapPeriod } from "./events.ts";
import { Buffer } from "node:buffer";
import type { SubscriptionRow } from "./apple.ts";

export type ServiceAccount = { client_email: string; private_key: string };
type Fetch = typeof fetch;

// Always Google's endpoint: a token_uri inside a tenant's JSON must not make us send signed JWTs elsewhere.
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";

/** Retrying will not help (purchase token unknown to Google): acknowledge the message and move on. */
export class PermanentError extends Error {}

export function parseServiceAccount(json: unknown): ServiceAccount | null {
  const o = json as Record<string, unknown> | null;
  if (!o || o.type !== "service_account") return null;
  if (typeof o.client_email !== "string" || !/^[^@\s]+@[^@\s]+$/.test(o.client_email)) return null;
  if (typeof o.private_key !== "string" || !o.private_key.includes("BEGIN PRIVATE KEY")) return null;
  return { client_email: o.client_email, private_key: o.private_key };
}

const b64url = (s: string | Uint8Array) => Buffer.from(s).toString("base64url");

/** Throws on a key that is not RSA PKCS#8, so uploads can be rejected up front. */
export const importRsaKey = (pem: string) =>
  crypto.subtle.importKey("pkcs8", Buffer.from(pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""), "base64"), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);

async function signJwt(sa: ServiceAccount, nowMs: number) {
  const key = await importRsaKey(sa.private_key);
  const iat = Math.floor(nowMs / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(new Uint8Array(sig))}`;
}

async function ok(r: Response, what: string) {
  if (r.status === 404 || r.status === 410) throw new PermanentError(`${what}: ${r.status}`);
  if (!r.ok) throw new Error(`${what}: ${r.status} ${(await r.text()).slice(0, 200)}`); // 5xx, 429, 401/403 config: retry
  return r;
}

/** Per-app Google client with an in-memory access-token cache. */
export function googleClient(sa: ServiceAccount, f: Fetch, now: () => number) {
  let cached: { token: string; until: number } | null = null;
  const token = async () => {
    if (cached && cached.until > now()) return cached.token;
    const r = await ok(await f(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: await signJwt(sa, now()) }),
    }), "google oauth");
    const j = (await r.json()) as { access_token: string; expires_in: number };
    cached = { token: j.access_token, until: now() + (j.expires_in - 60) * 1000 };
    return j.access_token;
  };
  const call = async (url: string, init: RequestInit = {}) =>
    ok(await f(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${await token()}` } }), "google play api");
  return {
    async subscription(pkg: string, purchaseToken: string) {
      return (await call(`${API}/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`)).json() as Promise<Record<string, any>>;
    },
    /** Voided purchases (type=1: one-time + subscriptions). Google keeps 30 days. */
    async voided(pkg: string, startTime: number, endTime: number, pageToken?: string) {
      const q = new URLSearchParams({ type: "1", startTime: String(startTime), endTime: String(endTime), ...(pageToken ? { token: pageToken } : {}) });
      return (await call(`${API}/${encodeURIComponent(pkg)}/purchases/voidedpurchases?${q}`)).json() as Promise<{
        voidedPurchases?: { purchaseToken: string; orderId?: string }[];
        tokenPagination?: { nextPageToken?: string };
      }>;
    },
    /** One-time product purchase (purchases.products, v3). */
    async product(pkg: string, productId: string, purchaseToken: string) {
      return (await call(`${API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`)).json() as Promise<Record<string, any>>;
    },
    async acknowledgeProduct(pkg: string, productId: string, purchaseToken: string) {
      await call(`${API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
    },
    // Unacknowledged new purchases are refunded and revoked by Google after 3 days.
    async acknowledge(pkg: string, productId: string, purchaseToken: string) {
      await call(`${API}/${encodeURIComponent(pkg)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
    },
  };
}

const finite = (n: number) => (Number.isFinite(n) ? n : null);
const money = (m: { units?: string; nanos?: number; currencyCode?: string } | undefined) => {
  const milli = m?.currencyCode ? finite(Number(m.units ?? 0) * 1000 + Math.round((m.nanos ?? 0) / 1e6)) : null;
  return { price_milli: milli, currency: milli === null ? null : m!.currencyCode! };
};

const STATE: Record<string, SubscriptionRow["status"] | null> = {
  SUBSCRIPTION_STATE_ACTIVE: "active",
  SUBSCRIPTION_STATE_CANCELED: "active", // auto_renew = 0, so reads report "cancelled" until expiryTime
  SUBSCRIPTION_STATE_IN_GRACE_PERIOD: "grace", // Google extends expiryTime through the grace period
  SUBSCRIPTION_STATE_ON_HOLD: "billing_retry", // expiryTime is in the past: no access
  SUBSCRIPTION_STATE_PAUSED: "paused", // resumes on the same token: not terminal
  SUBSCRIPTION_STATE_EXPIRED: "expired",
  SUBSCRIPTION_STATE_PENDING: null, // payment not done: no row
};

/**
 * ProductPurchase (one-time product) → row with lifetime access (expires_at null). Only purchased (purchaseState 0);
 * canceled (1) and pending (2) get no row. Invariant: a Google row has a null expires_at only if it is one-time.
 * ponytail: consumption is ignored (Google sends no notification when an app consumes): map only non-consumables
 * to an entitlement, or consumables count as lifetime access. No price: purchases.products doesn't give it.
 */
export function googleProductToRow(p: Record<string, any>, purchaseToken: string, productId: string, at: number): SubscriptionRow | null {
  if (p.purchaseState !== 0) return null;
  return {
    original_tx_id: purchaseToken,
    app_user_id: p.obfuscatedExternalAccountId || null,
    product_id: p.productId ?? productId,
    status: "active",
    expires_at: null,
    grace_expires_at: null,
    auto_renew: null,
    revoked_at: null,
    environment: p.purchaseType === 0 ? "Sandbox" : "Production", // 0 = license tester; 1 promo and 2 rewarded are real
    signed_date: at,
    started_at: finite(Number(p.purchaseTimeMillis)),
    offer: null,
    period: null,
    price_milli: null,
    currency: null,
  };
}

/** SubscriptionPurchaseV2 → row. `at` is the fetch time, which orders refetches. */
export function googleToSubscription(p: Record<string, any>, purchaseToken: string, at: number): SubscriptionRow | null {
  const status = STATE[p.subscriptionState];
  // ponytail: first line item only; add-on subscriptions (several items) need one row per item.
  const item = p.lineItems?.[0];
  if (!status || !item) return null;
  const phase = item.offerPhase;
  const offer = !phase ? null : phase.freeTrial ? "free_trial" : phase.basePrice ? "base" : "discount";
  const started = finite(Date.parse(p.startTime));
  const expires = finite(Date.parse(item.expiryTime));
  return {
    original_tx_id: purchaseToken,
    app_user_id: p.externalAccountIdentifiers?.obfuscatedExternalAccountId || null, // "" = none
    product_id: item.productId,
    status,
    expires_at: expires ?? at, // never null: null means lifetime access
    grace_expires_at: null,
    auto_renew: item.autoRenewingPlan ? (item.autoRenewingPlan.autoRenewEnabled ? 1 : 0) : null,
    revoked_at: null, // set only by voided/revoked notifications, and kept across refetches
    environment: p.testPurchase ? "Sandbox" : "Production",
    signed_date: at,
    started_at: started,
    offer,
    // Google gives no billing period. A full-price purchase fetched right after it started: expiry − start is one period.
    // Later periods get it from the renewal delta (withPeriod).
    period: offer === "base" && started !== null && expires !== null && at - started < 2 * 86_400_000 ? snapPeriod(expires - started) : null,
    // recurringPrice: Money, current list price without discounts or taxes (Google's wording).
    ...money(item.autoRenewingPlan?.recurringPrice),
  };
}
