// Verifies an Apple App Store JWS (signedPayload, signedTransactionInfo, signedRenewalInfo).
// Only node:crypto, so the same file runs in Node (self-host) and workerd (nodejs_compat).
import { X509Certificate, verify as cryptoVerify } from "node:crypto";
import { Buffer } from "node:buffer";

// Apple Root CA - G3, https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
export const APPLE_ROOT_G3_SHA256 =
  "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";

// DER-encoded OID TLVs of Apple's marker extensions.
const LEAF_OID = Buffer.from("060a2a864886f76364060b01", "hex"); // 1.2.840.113635.100.6.11.1
const INTER_OID = Buffer.from("060a2a864886f76364060201", "hex"); // 1.2.840.113635.100.6.2.1

const b64url = (s) => Buffer.from(s, "base64url");

// ponytail: OID presence via DER byte search, not a full ASN.1 parse; the OID only occurs as an extnID in practice.
const hasOid = (cert, oid) => cert.raw.includes(oid);

const within = (cert, date) =>
  date >= new Date(cert.validFrom) && date <= new Date(cert.validTo);

/**
 * @param {string} jws compact JWS from Apple
 * @param {{ root: X509Certificate, rootSha256?: string }} opts root is the pinned trust anchor
 * @returns {object} decoded payload
 */
// ponytail: no OCSP/online revocation check; add when an Apple intermediate is ever revoked.
export function verifyAppleJws(jws, { root, rootSha256 = APPLE_ROOT_G3_SHA256 }) {
  const parts = jws.split(".");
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
    { key: leaf.publicKey.export({ type: "spki", format: "pem" }), dsaEncoding: "ieee-p1363" },
    b64url(s),
  );
  if (!ok) throw new Error("bad signature");

  const payload = JSON.parse(b64url(p).toString("utf8"));
  // Apple payloads carry signedDate (ms); fall back to now.
  const at = new Date(payload.signedDate ?? Date.now());
  for (const c of [leaf, inter, root]) if (!within(c, at)) throw new Error(`certificate ${c.subject} not valid at ${at.toISOString()}`);
  return payload;
}

/** Full V2 notification: outer payload plus nested transaction/renewal JWS. */
export function verifyNotification(signedPayload, opts) {
  const n = verifyAppleJws(signedPayload, opts);
  const d = n.data ?? {};
  if (d.signedTransactionInfo) d.transactionInfo = verifyAppleJws(d.signedTransactionInfo, opts);
  if (d.signedRenewalInfo) d.renewalInfo = verifyAppleJws(d.signedRenewalInfo, opts);
  return n;
}
