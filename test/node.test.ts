// The self-host server boots, migrates and serves over real HTTP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../src/node.ts";

test("node server: boots on a free port, auth enforced, body capped", async () => {
  const s = start({ dbPath: ":memory:", port: 0, adminToken: "admin-token-for-tests-0123456789abcdef" });
  try {
    const base = `http://127.0.0.1:${await s.listening}`;
    assert.deepEqual(s.applied, ["0001_init.sql", "0002_google.sql", "0003_reconcile.sql", "0004_replaced.sql", "0005_webhooks.sql", "0006_prices.sql", "0007_renewal_margin.sql", "0008_lifecycle.sql", "0009_checked_at.sql", "0010_identity.sql", "0011_attributes.sql", "0012_sdk_purchase.sql"]);
    assert.equal((await fetch(`${base}/v1/customers/u1`)).status, 401);

    const created = await fetch(`${base}/v1/admin/apps`, {
      method: "POST",
      headers: { authorization: "Bearer admin-token-for-tests-0123456789abcdef" },
      body: JSON.stringify({ name: "Demo" }),
    });
    assert.equal(created.status, 201);
    const { keys } = (await created.json()) as any;
    assert.equal((await fetch(`${base}/v1/customers/u1`, { headers: { authorization: `Bearer ${keys.public}` } })).status, 200);

    const big = await fetch(`${base}/v1/apple/x/notifications`, { method: "POST", body: "x".repeat(1024 * 1024 + 1) });
    assert.equal(big.status, 413);
  } finally {
    s.close();
  }
});

test("node server: panel served under /panel/ with CSP, nothing outside it", async () => {
  const dist = mkdtempSync(join(tmpdir(), "panel-"));
  mkdirSync(join(dist, "panel", "assets"), { recursive: true });
  writeFileSync(join(dist, "panel", "index.html"), "<!doctype html><title>Panel</title>");
  writeFileSync(join(dist, "panel", "assets", "app.js"), "console.log(1)");
  writeFileSync(join(dist, "secret.txt"), "nope");
  const s = start({ dbPath: ":memory:", port: 0, panelDir: dist });
  try {
    const base = `http://127.0.0.1:${await s.listening}`;
    const index = await fetch(`${base}/panel/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get("content-security-policy")!, /script-src 'self';.*frame-ancestors 'none'/);
    assert.equal(index.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal((await fetch(`${base}/panel/assets/app.js`)).headers.get("content-type"), "text/javascript");
    assert.equal((await fetch(`${base}/panel`, { redirect: "manual" })).headers.get("location"), "/panel/");
    for (const p of ["/panel/..%2fsecret.txt", "/panel/%2e%2e/secret.txt", "/panel/..%5csecret.txt", "/panel/missing.js", "/panel/%E0%A4%A"])
      assert.equal((await fetch(`${base}${p}`)).status, 404, p);
    assert.equal((await fetch(`${base}/v1/customers/u1`)).status, 401); // API untouched
  } finally {
    s.close();
  }
});
