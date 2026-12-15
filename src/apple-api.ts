// App Store Server API client: ES256 JWT from the .p8 key, notification history.
// Facts from Apple's official app-store-server-library-node (docs pages need JS to render).
import { Buffer } from "node:buffer";

export type AppleApiCredentials = { key_id: string; issuer_id: string; private_key: string };
type Fetch = typeof fetch;

const BASE = { Production: "https://api.storekit.apple.com", Sandbox: "https://api.storekit-sandbox.apple.com" } as const;
export type AppleEnvironment = keyof typeof BASE;

const b64url = (s: string | Uint8Array) => Buffer.from(s).toString("base64url");
const pemDer = (pem: string) => Buffer.from(pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""), "base64");

/** Imports the .p8 (PKCS#8, P-256). Throws on anything else, so uploads can be rejected up front. */
export const importP8 = (pem: string) =>
  crypto.subtle.importKey("pkcs8", pemDer(pem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

export function parseAppleCredentials(o: Record<string, unknown> | null): AppleApiCredentials | null {
  if (!o) return null;
  const { key_id, issuer_id, private_key } = o;
  if (typeof key_id !== "string" || !/^[A-Z0-9]{10}$/.test(key_id)) return null;
  if (typeof issuer_id !== "string" || !/^[0-9a-f-]{36}$/i.test(issuer_id)) return null;
  if (typeof private_key !== "string" || !private_key.includes("BEGIN PRIVATE KEY") || private_key.length > 4096) return null;
  return { key_id, issuer_id, private_key };
}

/** Get All Subscription Statuses: latest signed transaction + renewal per subscription of that customer. */
export type StatusResponse = {
  environment?: string; bundleId?: string;
  data?: { subscriptionGroupIdentifier?: string; lastTransactions?: { originalTransactionId?: string; status?: number; signedTransactionInfo?: string; signedRenewalInfo?: string }[] }[];
};

export type HistoryPage = { notificationHistory?: { signedPayload?: string }[]; hasMore?: boolean; paginationToken?: string };

export function appleApiClient(c: AppleApiCredentials, bundleId: string, f: Fetch, now: () => number) {
  let cached: { jwt: string; until: number } | null = null;
  const bearer = async () => {
    if (cached && cached.until > now()) return cached.jwt;
    const iat = Math.floor(now() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: "ES256", kid: c.key_id, typ: "JWT" }))}.${b64url(JSON.stringify({ iss: c.issuer_id, iat, exp: iat + 300, aud: "appstoreconnect-v1", bid: bundleId }))}`;
    // crypto.subtle ECDSA output is raw r||s, which is exactly what JWS ES256 wants.
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await importP8(c.private_key), new TextEncoder().encode(unsigned));
    cached = { jwt: `${unsigned}.${b64url(new Uint8Array(sig))}`, until: now() + 240_000 };
    return cached.jwt;
  };
  return {
    /** Statuses for any transaction id of the customer; null when the id is unknown in that environment (404). */
    async statuses(env: AppleEnvironment, transactionId: string): Promise<StatusResponse | null> {
      const r = await f(`${BASE[env]}/inApps/v1/subscriptions/${encodeURIComponent(transactionId)}`, { headers: { authorization: `Bearer ${await bearer()}` } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`apple api ${env}: ${r.status}`);
      return r.json() as Promise<StatusResponse>;
    },
    /** Get Transaction Info: one signed transaction (non-renewing and lifetime purchases); null on 404. */
    async transaction(env: AppleEnvironment, transactionId: string): Promise<{ signedTransactionInfo?: string } | null> {
      const r = await f(`${BASE[env]}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, { headers: { authorization: `Bearer ${await bearer()}` } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`apple api ${env}: ${r.status}`);
      return r.json() as Promise<{ signedTransactionInfo?: string }>;
    },
    /** One page of notification history. Any non-2xx throws: the caller aborts the run without moving its cursor. */
    async history(env: AppleEnvironment, body: { startDate: number; endDate: number; onlyFailures?: boolean }, paginationToken?: string): Promise<HistoryPage> {
      const q = paginationToken ? `?paginationToken=${encodeURIComponent(paginationToken)}` : "";
      const r = await f(`${BASE[env]}/inApps/v1/notifications/history${q}`, {
        method: "POST",
        headers: { authorization: `Bearer ${await bearer()}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`apple api ${env}: ${r.status}`);
      return r.json() as Promise<HistoryPage>;
    },
  };
}
