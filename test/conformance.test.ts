// Runs docs/sdk/conformidad.json against the server: the contract any SDK must meet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createApp } from "../src/app.ts";
import { sqliteDb } from "../src/db.ts";
import { migrate, openDb } from "../src/node.ts";
import { anchor, DAY, jws } from "./helpers.ts";

const ADMIN = "admin-token-for-tests-0123456789abcdef";
const spec = JSON.parse(readFileSync(new URL("../docs/sdk/conformidad.json", import.meta.url), "utf8"));
const tx = (id: string) => jws({ originalTransactionId: id, transactionId: id, productId: "pro_monthly", type: "Auto-Renewable Subscription",
  bundleId: "com.example.app", environment: "Sandbox", signedDate: Date.now(), expiresDate: Date.now() + 20 * DAY });
const sub = (v: any, vars: Record<string, string>): any =>
  typeof v === "string" ? v.replace(/\{\{(\w+)(?::(\w+))?\}\}/g, (_, k, a) => (k === "apple_tx" ? tx(a) : vars[k] ?? assert.fail(`variable ${k}`)))
  : Array.isArray(v) ? v.map((x) => sub(x, vars)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x, vars)])) : v;
const subset = (got: any, want: any, at = "body"): void => {
  if (want && typeof want === "object") {
    assert.ok(got && typeof got === "object", `${at}: expected object`);
    for (const [k, v] of Object.entries(want)) subset(got[k], v, `${at}.${k}`);
    if (!Object.keys(want).length) assert.deepEqual(got, {}, `${at}: expected empty`);
  } else assert.equal(got, want, at);
};

for (const sc of spec.escenarios) test(`conformance: ${sc.nombre}`, async () => {
  const raw = openDb(":memory:");
  migrate(raw);
  const app = createApp({ db: sqliteDb(raw), apple: anchor, adminToken: ADMIN });
  const call = async (method: string, path: string, key: string | null, body?: unknown) => {
    const r = await app.request(path, { method, headers: key ? { authorization: `Bearer ${key}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const { keys } = (await call("POST", "/v1/admin/apps", ADMIN, { name: "Conformance", apple_bundle_id: "com.example.app" })).body;
  await call("PUT", "/v1/products/app_store/pro_monthly", keys.secret, { entitlements: ["pro"] });
  const k = { pk: keys.public, sk: keys.secret, null: null } as Record<string, string | null>;
  const vars: Record<string, string> = {};
  for (const [i, p] of sc.pasos.entries()) {
    const d = sub(p.do, vars);
    const r = await call(d.method, d.path, k[String(d.key)], d.body);
    assert.equal(r.status, p.expect.status, `paso ${i + 1}: ${d.method} ${d.path} → ${JSON.stringify(r.body)}`);
    if (p.expect.body) subset(r.body, sub(p.expect.body, vars), `paso ${i + 1} body`);
    for (const [name, field] of Object.entries(p.save ?? {})) vars[name] = r.body[field as string];
  }
});
