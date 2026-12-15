// node --test   (fixtures from gen-fixtures.sh)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { X509Certificate, createPrivateKey, sign } from "node:crypto";
import { verifyAppleJws, verifyNotification } from "./verify.mjs";

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
const cert = (n) => new X509Certificate(fx(`${n}.pem`));
const der64 = (n) => cert(n).raw.toString("base64");
const root = cert("root");
const opts = { root, rootSha256: root.fingerprint256 };

function jws(payload, { leaf = "leaf", inter = "inter", alg = "ES256", signer = leaf } = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = enc({ alg, x5c: [der64(leaf), der64(inter), der64("root")] });
  const p = enc(payload);
  const s = sign("sha256", Buffer.from(`${h}.${p}`), {
    key: createPrivateKey(fx(`${signer}.key`)),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${h}.${p}.${s}`;
}
const now = { signedDate: Date.now(), notificationType: "DID_RENEW" };

test("valid JWS verifies", () => {
  assert.equal(verifyAppleJws(jws(now), opts).notificationType, "DID_RENEW");
});

test("full notification verifies nested JWS", () => {
  const outer = jws({ ...now, data: { signedTransactionInfo: jws({ signedDate: Date.now(), transactionId: "1" }), signedRenewalInfo: jws({ signedDate: Date.now() }) } });
  const n = verifyNotification(outer, opts);
  assert.equal(n.data.transactionInfo.transactionId, "1");
});

const rejects = (name, token, re, o = opts) => test(`rejects: ${name}`, () => assert.throws(() => verifyAppleJws(token, o), re));

rejects("wrong alg", jws(now, { alg: "HS256" }), /unsupported alg/);
rejects("foreign root", jws(now), /intermediate not signed by pinned root/, { root: cert("foreign_root"), rootSha256: cert("foreign_root").fingerprint256 });
rejects("unpinned root", jws(now), /not the pinned root/, { root }); // default pin = real Apple G3
rejects("leaf without Apple OID", jws(now, { leaf: "leaf_nooid" }), /leaf missing Apple marker OID/);
rejects("leaf as intermediate", jws(now, { inter: "leaf" }), /not a CA/);
rejects("expired at signedDate", jws({ signedDate: Date.parse("2045-01-01") }), /not valid at/);
rejects("signed by wrong key", jws(now, { signer: "leaf_nooid" }), /bad signature/);
test("rejects: tampered payload", () => {
  const [h, , s] = jws(now).split(".");
  const p = Buffer.from(JSON.stringify({ ...now, notificationType: "REFUND" })).toString("base64url");
  assert.throws(() => verifyAppleJws(`${h}.${p}.${s}`, opts), /bad signature/);
});

test("real Apple Root CA G3 matches the pinned fingerprint", () => {
  const g3 = new X509Certificate(fx("AppleRootCA-G3.cer"));
  assert.throws(() => verifyAppleJws(jws(now), { root: g3 }), /intermediate not signed by pinned root/); // pin passes, chain fails
});
