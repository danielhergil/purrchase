// Spike: does verify.mjs run in workerd? GET /?n=1 builds and verifies n full notifications
// (outer + transaction + renewal = 3 JWS each) with the test chain.
import { X509Certificate, sign } from "node:crypto";
import { Buffer } from "node:buffer";
import { verifyNotification } from "./verify.mjs";
import rootPem from "./fixtures/root.pem";
import interPem from "./fixtures/inter.pem";
import leafPem from "./fixtures/leaf.pem";
import leafKey from "./fixtures/leaf.key";

const root = new X509Certificate(rootPem);
const x5c = [leafPem, interPem, rootPem].map((p) => new X509Certificate(p).raw.toString("base64"));
const key = leafKey; // workerd: sign() rejects a KeyObject inside {key, dsaEncoding}; PEM string works
const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jws = (payload) => {
  const hp = `${enc({ alg: "ES256", x5c })}.${enc(payload)}`;
  return `${hp}.${sign("sha256", Buffer.from(hp), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
};

export default {
  async fetch(req) {
    const n = Math.min(Number(new URL(req.url).searchParams.get("n") ?? 1), 1000);
    const d = Date.now();
    const notif = jws({ signedDate: d, notificationType: "DID_RENEW", data: { signedTransactionInfo: jws({ signedDate: d, transactionId: "1" }), signedRenewalInfo: jws({ signedDate: d }) } });
    let out;
    for (let i = 0; i < n; i++) out = verifyNotification(notif, { root, rootSha256: root.fingerprint256 });
    return Response.json({ ok: true, n, type: out.notificationType, tx: out.data.transactionInfo.transactionId });
  },
};
