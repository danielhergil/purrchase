import { test } from "node:test";
import assert from "node:assert/strict";
import { appleToSubscription, verifyAppleJws, verifyNotification } from "../src/apple.ts";
import { anchor, appleG3, cert, DAY, jws, notification, root } from "./helpers.ts";

const now = { signedDate: Date.now(), notificationType: "DID_RENEW" };

test("valid JWS verifies, nested JWS too", () => {
  const n = verifyNotification(notification("DID_RENEW", { status: 1 }), anchor);
  assert.equal(n.data.transactionInfo.productId, "pro_monthly");
  assert.equal(n.data.renewalInfo.autoRenewStatus, 1);
});

const rejects = (name: string, token: string, re: RegExp, o: object = anchor) =>
  test(`rejects: ${name}`, () => assert.throws(() => verifyAppleJws(token, o as typeof anchor), re));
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
  assert.throws(() => verifyAppleJws(`${h}.${p}.${s}`, anchor), /bad signature/);
});
test("real Apple Root CA G3 matches the pinned fingerprint", () => {
  assert.throws(() => verifyAppleJws(jws(now), { root: appleG3 }), /intermediate not signed by pinned root/); // pin passes, chain fails
});

// Status mapping, table-driven: [case, notification, expected fields]
const t0 = Date.now();
const map = (type: string, o: Parameters<typeof notification>[1] = {}) =>
  appleToSubscription(verifyNotification(notification(type, { signedDate: t0, ...o }), anchor));

const cases: [string, ReturnType<typeof map>, object][] = [
  ["SUBSCRIBED → active", map("SUBSCRIBED", { status: 1 }), { status: "active", expires_at: t0 + 30 * DAY, auto_renew: 1, app_user_id: "user-1" }],
  ["DID_FAIL_TO_RENEW grace", map("DID_FAIL_TO_RENEW", { subtype: "GRACE_PERIOD", status: 4, renewal: { gracePeriodExpiresDate: t0 + 6 * DAY } }), { status: "grace", grace_expires_at: t0 + 6 * DAY }],
  ["DID_FAIL_TO_RENEW billing retry", map("DID_FAIL_TO_RENEW", { status: 3 }), { status: "billing_retry" }],
  ["DID_CHANGE_RENEWAL_STATUS off", map("DID_CHANGE_RENEWAL_STATUS", { status: 1, renewal: { autoRenewStatus: 0 } }), { status: "active", auto_renew: 0 }],
  ["EXPIRED", map("EXPIRED", { status: 2, tx: { expiresDate: t0 - DAY } }), { status: "expired" }],
  ["REFUND sets revoked_at", map("REFUND", { status: 5, tx: { revocationDate: t0 - 1000 } }), { status: "revoked", revoked_at: t0 - 1000 }],
  ["REVOKE without revocationDate", map("REVOKE", { status: 5 }), { status: "revoked", revoked_at: t0 }],
  ["REFUND_REVERSED clears revocation", map("REFUND_REVERSED", { status: 1 }), { status: "active", revoked_at: null }],
  ["lifetime purchase", map("ONE_TIME_CHARGE", { renewal: null, tx: { type: "Non-Consumable", expiresDate: undefined } }), { status: "active", expires_at: null, auto_renew: null }],
];
for (const [name, got, want] of cases) test(`maps ${name}`, () => assert.deepEqual({ ...got, ...want }, got));

test("ignores TEST and consumables", () => {
  assert.equal(appleToSubscription({ notificationType: "TEST", signedDate: t0, data: { bundleId: "x" } }), null);
  assert.equal(map("ONE_TIME_CHARGE", { renewal: null, tx: { type: "Consumable" } }), null);
});
