// Fake Apple-like chain (test/gen-fixtures.sh) and a JWS signer for it.
import { readFileSync } from "node:fs";
import { X509Certificate, createPrivateKey, sign } from "node:crypto";

const fx = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
export const cert = (n: string) => new X509Certificate(fx(`${n}.pem`));
const der64 = (n: string) => cert(n).raw.toString("base64");
export const root = cert("root");
export const anchor = { root, rootSha256: root.fingerprint256 };
export const appleG3 = new X509Certificate(readFileSync(new URL("../certs/AppleRootCA-G3.cer", import.meta.url)));

export function jws(payload: object, { leaf = "leaf", inter = "inter", alg = "ES256", signer = "" } = {}) {
  signer ||= leaf;
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = enc({ alg, x5c: [der64(leaf), der64(inter), der64("root")] });
  const p = enc(payload);
  const s = sign("sha256", Buffer.from(`${h}.${p}`), { key: createPrivateKey(fx(`${signer}.key`)), dsaEncoding: "ieee-p1363" });
  return `${h}.${p}.${s.toString("base64url")}`;
}

const DAY = 86_400_000;
let seq = 0;

/** Signed V2 notification as Apple would send it. tx/renewal fields override sane defaults. */
export function notification(type: string, o: { subtype?: string; status?: number; signedDate?: number; bundleId?: string; tx?: object; renewal?: object | null; uuid?: string } = {}) {
  const signedDate = o.signedDate ?? Date.now();
  const tx = { originalTransactionId: "1000", transactionId: `t${++seq}`, productId: "pro_monthly", type: "Auto-Renewable Subscription",
    appAccountToken: "user-1", expiresDate: signedDate + 30 * DAY, environment: "Sandbox", signedDate, ...o.tx };
  const data: Record<string, unknown> = { bundleId: o.bundleId ?? "com.example.app", environment: "Sandbox", signedTransactionInfo: jws(tx) };
  if (o.status !== undefined) data.status = o.status;
  if (o.renewal !== null) data.signedRenewalInfo = jws({ autoRenewStatus: 1, signedDate, ...o.renewal });
  return jws({ notificationType: type, subtype: o.subtype, notificationUUID: o.uuid ?? crypto.randomUUID(), signedDate, data });
}

export { DAY };
