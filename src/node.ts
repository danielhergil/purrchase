// Self-host entry: node:http + node:sqlite, no extra dependencies.
// Run: node --experimental-strip-types src/node.ts   (env: PORT, HOST, DATABASE_PATH, ADMIN_TOKEN, CREDENTIALS_KEY)
import { createServer, type Server } from "node:http";
import { readFileSync, readdirSync, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { X509Certificate } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.ts";
import { sqliteDb } from "./db.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BODY = 1024 * 1024; // Apple notifications are a few KB

// The panel holds a secret key in the browser: strict CSP (no inline script/style, same-origin only) makes XSS and
// exfiltration much harder. Keep in sync with dashboard/_headers (Cloudflare).
export const PANEL_HEADERS = {
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };

/** Built panel files under /panel/ (dashboard/dist/panel). Never serves anything outside that folder. */
function panelFile(dist: string, pathname: string): { body: Buffer; type: string } | null {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname.slice("/panel/".length)) || "index.html";
  } catch {
    return null;
  }
  const root = resolve(dist, "panel");
  const file = resolve(root, rel);
  if (!file.startsWith(root + sep)) return null;
  try {
    if (!statSync(file).isFile()) return null;
    return { body: readFileSync(file), type: TYPES[extname(file)] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

/** Applies migrations/*.sql in name order, each once, each in its own transaction. */
export function migrate(db: DatabaseSync, dir = join(ROOT, "migrations")) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = new Set((db.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    db.exec("BEGIN");
    try {
      db.exec(readFileSync(join(dir, name), "utf8"));
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
      db.exec("COMMIT");
      applied.push(name);
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`migration ${name} failed: ${(e as Error).message}`);
    }
  }
  return applied;
}

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  return db;
}

/** reconcileEveryMs: 0 = off (tests); the CLI defaults to hourly. */
export function start({ dbPath = "data/subs.db", port = 8080, host = "127.0.0.1", adminToken = "", credentialsKey = "", reconcileEveryMs = 0, webhookAllowInsecure = false,
  panelDir = join(ROOT, "dashboard", "dist") } = {}) {
  const raw = openDb(dbPath);
  const applied = migrate(raw);
  const apple = { root: new X509Certificate(readFileSync(join(ROOT, "certs", "AppleRootCA-G3.cer"))) };
  const app = createApp({ db: sqliteDb(raw), apple, adminToken, credentialsKey, webhookAllowInsecure });

  const server: Server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path === "/panel") return void res.writeHead(301, { location: "/panel/" }).end();
      if (path.startsWith("/panel/")) {
        const f = req.method === "GET" || req.method === "HEAD" ? panelFile(panelDir, path) : null;
        if (!f) return void res.writeHead(404, { "content-type": "text/plain", ...PANEL_HEADERS }).end("not found");
        return void res.writeHead(200, { "content-type": f.type, ...PANEL_HEADERS }).end(req.method === "HEAD" ? undefined : f.body);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
          res.writeHead(413, { "content-type": "application/json" }).end('{"error":"body too large"}');
          return;
        }
        chunks.push(chunk);
      }
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      // Fixed base: never trust the Host header for anything.
      const r = await app.fetch(new Request(new URL(req.url ?? "/", "http://localhost"), {
        method: req.method,
        headers: Object.entries(req.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, Array.isArray(v) ? v.join(", ") : v]])) as [string, string][],
        body: hasBody ? Buffer.concat(chunks) : undefined,
      }));
      res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end('{"error":"internal error"}');
    }
  });
  const timer = reconcileEveryMs > 0
    ? setInterval(() => app.reconcileAll().then((r) => console.log("reconcile", JSON.stringify(r)), (e) => console.error("reconcile", e)), reconcileEveryMs)
    : undefined;
  return { server, applied, listening: new Promise<number>((ok) => server.listen(port, host, () => ok((server.address() as { port: number }).port))), close: () => { clearInterval(timer); server.close(); raw.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) console.warn("ADMIN_TOKEN unset or < 32 chars: /v1/admin is disabled");
  if (!env.CREDENTIALS_KEY) console.warn("CREDENTIALS_KEY unset: store credentials (Google Play) cannot be saved");
  const s = start({ dbPath: env.DATABASE_PATH, port: Number(env.PORT ?? 8080), host: env.HOST, adminToken: env.ADMIN_TOKEN, credentialsKey: env.CREDENTIALS_KEY,
    reconcileEveryMs: Number(env.RECONCILE_INTERVAL_MINUTES ?? 60) * 60_000, webhookAllowInsecure: env.WEBHOOK_ALLOW_INSECURE === "1" });
  if (s.applied.length) console.log(`applied migrations: ${s.applied.join(", ")}`);
  s.listening.then((p) => console.log(`listening on http://${env.HOST ?? "127.0.0.1"}:${p}`));
}
