// Outgoing webhook delivery: URL validation (SSRF), HMAC signing, retry schedule.

/** Rejects non-https and private/loopback targets. allowInsecure (self-host dev only) permits http and local hosts. */
export function webhookUrlError(raw: unknown, allowInsecure = false): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return "url must be a string (max 2048 chars)";
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "invalid url";
  }
  if (u.username || u.password) return "url must not contain credentials";
  if (allowInsecure) return u.protocol === "https:" || u.protocol === "http:" ? null : "url must be http(s)";
  if (u.protocol !== "https:") return "url must be https";
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(h) || privateIp(h)) return "url must point to a public host";
  // ponytail: a public name that resolves to a private IP (DNS rebinding) passes; resolve-and-pin if self-hosters expose internal services.
  return null;
}

function privateIp(h: string) {
  const v4 = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/); // WHATWG URL already normalized 0x7f.1, 2130706433, ...
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return h.includes(":") && (h === "::" || h === "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("::ffff:"));
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Header value `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`; the timestamp stops replays. */
export async function sign(secret: string, body: string, nowMs: number) {
  const t = Math.floor(nowMs / 1000);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `t=${t},v1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)))}`;
}

// Delay before attempt n+1. Last one ~3 days after the first, then the event is marked failed.
// ponytail: on Workers retries only run on the hourly cron, so short delays round up to the next hour.
export const BACKOFF = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000, 12 * 3_600_000, 24 * 3_600_000, 24 * 3_600_000];
export const nextAttempt = (attempts: number, now: number) => (attempts >= BACKOFF.length ? null : now + BACKOFF[attempts - 1]);
