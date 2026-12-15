// Cloudflare Workers entry. D1 is the Db; Apple Root CA G3 is bundled as a Data module.
import { X509Certificate } from "node:crypto";
import { Buffer } from "node:buffer";
// @ts-expect-error wrangler "Data" rule turns .cer into an ArrayBuffer
import appleRootDer from "../certs/AppleRootCA-G3.cer";
import { createApp } from "./app.ts";
import type { Db } from "./db.ts";

let app: ReturnType<typeof createApp> | undefined;

type Env = { DB: Db; ADMIN_TOKEN?: string; CREDENTIALS_KEY?: string; RECONCILE_BUDGET?: string; WEBHOOK_ALLOW_INSECURE?: string };
type Ctx = { waitUntil(p: Promise<unknown>): void };

// ADMIN_TOKEN, CREDENTIALS_KEY: .dev.vars locally, wrangler secrets when deployed.
const getApp = (env: Env) =>
  (app ??= createApp({
    db: env.DB, apple: { root: new X509Certificate(Buffer.from(appleRootDer)) }, adminToken: env.ADMIN_TOKEN, credentialsKey: env.CREDENTIALS_KEY,
    reconcileBudget: env.RECONCILE_BUDGET ? Number(env.RECONCILE_BUDGET) : undefined, webhookAllowInsecure: env.WEBHOOK_ALLOW_INSECURE === "1",
  }));

export default {
  fetch(req: Request, env: Env, ctx: Ctx) {
    return getApp(env).fetch(req, env, ctx as never);
  },
  // Cron trigger (wrangler.jsonc "triggers"): recover notifications Apple failed to deliver.
  scheduled(_event: unknown, env: Env, ctx: Ctx) {
    ctx.waitUntil(getApp(env).reconcileAll().then((r) => console.log("reconcile", JSON.stringify(r))));
  },
};
