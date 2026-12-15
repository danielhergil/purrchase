# Spike: Apple JWS verification on Node + Cloudflare Workers

`verify.mjs`: zero-dependency verifier (node:crypto only) for App Store Server Notifications V2.
Tests: `bash gen-fixtures.sh && npm test` (11 cases, fake P-256 chain). Worker: `npx wrangler dev`.

## Results (2026-12-10)
- Node 22: 11/11 tests pass.
- workerd (nodejs_compat): `X509Certificate`, `checkIssued`, `verify` work. `crypto.verify/sign`
  reject a KeyObject inside `{key, dsaEncoding}`; passing the key as PEM works in both runtimes.
- Deployed (`spike-jws`, colo MAD), CPU time from `wrangler tail`, each request = sign 3 JWS + verify n full notifications (3 JWS each):

| n | cpuTime (ms) |
|---|---|
| 1 | 2, 5, 5, 8, 11 |
| 10 | 14, 24 |
| 100 | 113 |

Marginal cost ≈ 1.1 ms CPU per full notification (3 JWS + chains). Fits the Free 10 ms limit warm;
cold/noisy requests can approach it. Production runs on Workers Paid anyway.

Not done: real Apple-signed notification (needs App Store Connect "Request a Test Notification"); OCSP.
