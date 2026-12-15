// Apple App Store Server Notifications V2: verify the JWS chain, then map to a subscription row.
// Only node:crypto, so it runs in Node (self-host) and workerd (nodejs_compat).
import { X509Certificate, verify as cryptoVerify } from "node:crypto";
import { Buffer } from "node:buffer";

// Apple Root CA - G3, https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
export const APPLE_ROOT_G3_SHA256 =
  "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";

// DER-encoded OID TLVs of Apple's marker extensions.
const LEAF_OID = Buffer.from("060a2a864886f76364060b01", "hex"); // 1.2.840.113635.100.6.11.1
const INTER_OID = Buffer.from("060a2a864886f76364060201", "hex"); // 1.2.840.113635.100.6.2.1

export type TrustAnchor = { root: X509Certificate; rootSha256?: string };
type Json = Record<string, any>;

const b64url = (s: string) => Buffer.from(s, "base64url");
// ponytail: OID presence via DER byte search, not a full ASN.1 parse; the OID only occurs as an extnID in practice.
const hasOid = (cert: X509Certificate, oid: Buffer) => cert.raw.includes(oid);
const within = (cert: X509Certificate, at: Date) => at >= new Date(cert.validFrom) && at <= new Date(cert.validTo);

// ponytail: no OCSP/online revocation check; add when an Apple intermediate is ever revoked.
export function verifyAppleJws(jws: string, { root, rootSha256 = APPLE_ROOT_G3_SHA256 }: TrustAnchor): Json {
  const parts = String(jws).split(".");
  if (parts.length !== 3) throw new Error("malformed JWS");
  const [h, p, s] = parts;
  const header = JSON.parse(b64url(h).toString("utf8"));
  if (header.alg !== "ES256") throw new Error(`unsupported alg ${header.alg}`);
  if (!Array.isArray(header.x5c) || header.x5c.length < 2) throw new Error("missing x5c chain");
  if (root.fingerprint256 !== rootSha256) throw new Error("trust anchor is not the pinned root");

  // Never trust a root shipped inside x5c: chain leaf -> intermediate -> pinned root.
  const leaf = new X509Certificate(Buffer.from(header.x5c[0], "base64"));
  const inter = new X509Certificate(Buffer.from(header.x5c[1], "base64"));
  if (!inter.ca) throw new Error("intermediate is not a CA");
  if (!leaf.checkIssued(inter) || !leaf.verify(inter.publicKey)) throw new Error("leaf not signed by intermediate");
  if (!inter.checkIssued(root) || !inter.verify(root.publicKey)) throw new Error("intermediate not signed by pinned root");
  if (!hasOid(leaf, LEAF_OID)) throw new Error("leaf missing Apple marker OID");
  if (!hasOid(inter, INTER_OID)) throw new Error("intermediate missing Apple marker OID");

  const ok = cryptoVerify(
    "sha256",
    Buffer.from(`${h}.${p}`),
    // JWS uses raw r||s, not DER. PEM string because workerd rejects a KeyObject inside {key, dsaEncoding}.
    { key: leaf.publicKey.export({ type: "spki", format: "pem" }) as string, dsaEncoding: "ieee-p1363" },
    b64url(s),
  );
  if (!ok) throw new Error("bad signature");

  const payload = JSON.parse(b64url(p).toString("utf8"));
  const at = new Date(payload.signedDate ?? Date.now());
  for (const c of [leaf, inter, root]) if (!within(c, at)) throw new Error(`certificate ${c.subject} not valid at ${at.toISOString()}`);
  return payload;
}

/** Full V2 notification: outer payload plus nested transaction/renewal JWS, all verified. */
export function verifyNotification(signedPayload: string, anchor: TrustAnchor): Json {
  const n = verifyAppleJws(signedPayload, anchor);
  const d = n.data ?? {};
  if (d.signedTransactionInfo) d.transactionInfo = verifyAppleJws(d.signedTransactionInfo, anchor);
  if (d.signedRenewalInfo) d.renewalInfo = verifyAppleJws(d.signedRenewalInfo, anchor);
  return n;
}

import { snapPeriod } from "./events.ts";

export type SubscriptionRow = {
  original_tx_id: string;
  app_user_id: string | null;
  product_id: string;
  status: "active" | "grace" | "billing_retry" | "paused" | "expired" | "revoked"; // expired = terminal
  expires_at: number | null;
  grace_expires_at: number | null;
  auto_renew: number | null;
  revoked_at: number | null;
  environment: string;
  signed_date: number;
  /** Next renewal's price x1000 in currency (ISO 4217). Apple: renewalPrice (tx price if no renewal info);
   *  Google: recurringPrice (list price, no discounts or tax). */
  price_milli: number | null;
  currency: string | null;
  /** First purchase of the series. Earliest value wins. */
  started_at?: number | null;
  /** Billing period (P1W…P1Y), only when it can be told for sure; null = unknown, keeps the stored one. */
  period?: string | null;
  /** Phase of the current period: base, free_trial, discount; null = unknown. */
  offer?: "base" | "free_trial" | "discount" | null;
};

// data.status of auto-renewable subscriptions.
const STATUS = { 1: "active", 2: "expired", 3: "billing_retry", 4: "grace", 5: "revoked" } as const;

// Refund requests and declined refunds may carry an older period's transaction; they never change access.
const NO_STATE_CHANGE = new Set(["CONSUMPTION_REQUEST", "REFUND_DECLINED"]);

/** Current state carried by a verified notification, or null when it changes no purchase (TEST, summaries, consumables). */
export function appleToSubscription(n: Json): SubscriptionRow | null {
  const d = n.data ?? {};
  const tx = d.transactionInfo;
  // ponytail: consumables are not tracked as access; add a purchases table when the SDK needs their history.
  if (!tx || tx.type === "Consumable" || NO_STATE_CHANGE.has(n.notificationType)) return null;
  const r = d.renewalInfo;
  // ponytail: a REFUND of an older period also moves expires_at back and revokes the whole purchase; refunds hit the
  // latest transaction in practice. Fix if it shows up: apply revocation only when tx.expiresDate >= the stored one.
  const revoked_at = tx.revocationDate ?? (n.notificationType === "REVOKE" ? n.signedDate : null);
  const expires_at = tx.expiresDate ?? null;
  const offer = tx.offerDiscountType === "FREE_TRIAL" ? "free_trial" : tx.offerType ? "discount" : "base";
  const status: SubscriptionRow["status"] =
    revoked_at ? "revoked"
    : STATUS[d.status as keyof typeof STATUS] // auto-renewables always carry data.status
    ?? (expires_at !== null && expires_at <= n.signedDate ? "expired" : "active"); // lifetime / non-renewing
  return {
    original_tx_id: tx.originalTransactionId,
    app_user_id: tx.appAccountToken ?? null,
    product_id: tx.productId,
    status,
    expires_at,
    grace_expires_at: r?.gracePeriodExpiresDate ?? null,
    auto_renew: r ? r.autoRenewStatus : null,
    revoked_at,
    environment: d.environment ?? tx.environment,
    signed_date: n.signedDate,
    started_at: tx.originalPurchaseDate ?? null,
    offer,
    // Offer periods can be shorter (a 7-day trial on a monthly plan): only a full-price period tells the plan's length.
    period: tx.type === "Auto-Renewable Subscription" && offer === "base" && expires_at && tx.purchaseDate ? snapPeriod(expires_at - tx.purchaseDate) : null,
    // The next charge, like Google's: tx.price after a free trial is 0, which would make a failed charge "lose 0".
    ...(Number.isInteger(r?.renewalPrice) && typeof r.currency === "string"
      ? { price_milli: r.renewalPrice, currency: r.currency }
      : { price_milli: Number.isInteger(tx.price) ? tx.price : null, currency: typeof tx.currency === "string" ? tx.currency : null }),
  };
}
