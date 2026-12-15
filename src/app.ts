// HTTP API. Runtime-agnostic: the Worker and the Node self-host build both call createApp().
import { Hono, type Context } from "hono";
import { etag } from "hono/etag";
import { Buffer } from "node:buffer";
import { appleToSubscription, verifyAppleJws, verifyNotification, type SubscriptionRow, type TrustAnchor } from "./apple.ts";
import type { Db, Stmt } from "./db.ts";
import { googleClient, googleProductToRow, googleToSubscription, importRsaKey, parseServiceAccount, PermanentError, type ServiceAccount } from "./google.ts";
import { appleApiClient, importP8, parseAppleCredentials, type AppleApiCredentials, type AppleEnvironment, type StatusResponse } from "./apple-api.ts";
import { createVault } from "./vault.ts";
import { deadline, eventSteps, expirationId, lifecycle, merge, outbox, payload, periodMonths, price, withPeriod, type Snap, type Source, type Store } from "./events.ts";
import { nextAttempt, sign, webhookUrlError } from "./webhooks.ts";

/**
 * adminToken: operator secret for /v1/admin; admin routes are off (404) unless it is set and >= 32 chars.
 * credentialsKey: 32 bytes base64url encrypting store credentials; credential routes refuse without it.
 */
export type AppOptions = {
  db: Db; apple: TrustAnchor; adminToken?: string; credentialsKey?: string; fetch?: typeof fetch; now?: () => number;
  /** Max notifications verified per app per reconcile run (~1.1 ms CPU each). Workers free plan allows ~10 ms per invocation. */
  reconcileBudget?: number;
  /** Self-host dev only: lets webhooks target http:// and local hosts. */
  webhookAllowInsecure?: boolean;
};

const DAY = 86_400_000;
const MAX_RENEWAL_MARGIN_HOURS = 72;
// Apple retries a failed notification for several days (5 retries, last ~3 days after the 4th; from memory, unverified):
// re-scan a week back so a notification that only becomes a "failure" after its last retry is still caught.
const RECONCILE_OVERLAP = 7 * DAY;
const RECONCILE_BACKFILL = 30 * DAY; // first run
const APPLE_HISTORY_MAX = 180 * DAY - DAY; // Apple keeps 180 days; stay inside

/** notificationUUID without verifying: only a lookup key to skip what we already processed. */
const peekUuid = (jws: string): string | null => {
  try {
    return JSON.parse(Buffer.from(jws.split(".")[1], "base64url").toString("utf8")).notificationUUID ?? null;
  } catch {
    return null;
  }
};

/** Anonymous ids: ours ($anon_<uuid>) and RevenueCat's, so customers imported from it count as anonymous. */
const ANON = /^(\$anon_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\$RCAnonymousID:[0-9a-f]{32})$/i;
const BLOCKED_IDS = new Set(["no_user", "null", "none", "nil", "(null)", "nan", "", "unidentified", "undefined", "unknown", "anonymous", "guest", "-1", "0", "[]", "{}", "[object object]"]);
/** What the app may send as app_user_id (public-key routes only; imports from a secret key accept anything). */
const validUserId = (id: unknown): id is string =>
  typeof id === "string" && id.length >= 1 && id.length <= 100 && !id.includes("/") && !/[\x00-\x1f\x7f]/.test(id)
  && !BLOCKED_IDS.has(id.toLowerCase()) && (!id.startsWith("$") || ANON.test(id));

/** Reserved attribute keys (same names as RevenueCat's so migrating needs no changes). */
const RESERVED_ATTRS = new Set(["$displayName", "$email", "$phoneNumber", "$apnsTokens", "$fcmTokens", "$attConsentStatus", "$idfa", "$idfv", "$gpsAdId", "$androidId", "$amazonAdId",
  "$ip", "$adjustId", "$appsflyerId", "$amplitudeDeviceId", "$amplitudeUserId", "$brazeAliasName", "$brazeAliasLabel", "$clevertapId", "$fbAnonId", "$mparticleId", "$onesignalId",
  "$airshipChannelId", "$iterableUserId", "$iterableCampaignId", "$iterableTemplateId", "$firebaseAppInstanceId", "$mixpanelDistinctId", "$kochavaDeviceId", "$singularDeviceId",
  "$limitDataSharing", "$tenjinId", "$posthogUserId", "$deviceVersion", "$customerioId", "$appstackId", "$mediaSource", "$campaign", "$adGroup", "$ad", "$keyword", "$creative",
  "$appleAdsCampaignId", "$appleAdsAdGroupId", "$appleAdsKeywordId", "$claimType", "$conversionType", "$appleAdsCountryOrRegion", "$supplyPlacement", "$appleAdsOrgId", "$appleAdsAdId"]);
/** Once set, these keep the install's value: device identifiers and attribution data. */
const IMMUTABLE_ATTRS = new Set(["$idfa", "$idfv", "$gpsAdId", "$ip", "$mediaSource", "$campaign", "$adGroup", "$ad", "$keyword", "$creative", "$appleAdsCampaignId", "$appleAdsAdGroupId",
  "$appleAdsKeywordId", "$claimType", "$conversionType", "$appleAdsCountryOrRegion", "$supplyPlacement", "$appleAdsOrgId", "$appleAdsAdId"]);
const CUSTOM_ATTR_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const MAX_CUSTOM_ATTRS = 50;

const STORES = ["app_store", "google_play"]; // stripe: next
const PACKAGE_NAME = /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/;
const ENTITLEMENT = /^[A-Za-z0-9_.-]{1,64}$/;
const BUNDLE_ID = /^[A-Za-z0-9.-]{1,155}$/;

const newKey = (kind: "pk" | "sk") => `${kind}_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")}`;
const bearer = (c: Context) => (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
// Malformed JSON is the client's fault: 400, not 500.
const jsonBody = async (c: Context): Promise<Record<string, any> | null> => {
  try {
    const b = await c.req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
};

const sha256hex = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

// Drop the raw nested JWS strings; their decoded, verified copies stay.
const stripSigned = (k: string, v: unknown) => (k.startsWith("signed") && typeof v === "string" ? undefined : v);

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function createApp({ db, apple, adminToken, credentialsKey, fetch: f = (...a) => fetch(...a), now = Date.now, reconcileBudget = 50, webhookAllowInsecure = false }: AppOptions) {
  const app = new Hono();

  // Every error answer carries a `hint`: what to do next, written for a person or a coding agent.
  // ponytail: one table instead of a hint at each of the ~60 call sites; add a row when an error needs its own advice.
  const HINTS: [RegExp, string][] = [
    [/invalid api key|invalid admin token/, "Send 'Authorization: Bearer <key>'. Keys are shown once at creation; make another with POST /v1/keys (sk_) or POST /v1/admin/apps."],
    [/needs a secret key/, "This route needs the secret key (sk_), which must never ship inside an app. The public key (pk_) only does identify, purchases, customer reads and attributes."],
    [/CREDENTIALS_KEY/, "The server operator must set CREDENTIALS_KEY (32 random bytes, base64url) before store credentials can be saved. See docs/servidor/ejecucion.md."],
    [/bundle_mismatch|bundle id does not match/, "The purchase belongs to another app. Check apple_bundle_id with GET /v1/app and fix it with PATCH /v1/app."],
    [/already_linked/, "Another customer already owns this purchase and either the app's transfer_policy is 'keep' or the call was an automatic sync (background:true), which never takes a purchase from a real customer. An explicit restore (no background flag) applies the policy. To change the policy use PATCH /v1/app {\"transfer_policy\":\"transfer\"} or move it with PUT /v1/subscriptions/:store/:id/owner."],
    [/invalid app_user_id/, "Use 1-100 characters, no '/', not a reserved word like 'null' or 'guest'. Anonymous ids look like $anon_<uuid>."],
    [/invalid signed_transaction|signed_transaction:|invalid signature/, "Send the StoreKit 2 jwsRepresentation of a real App Store transaction. Xcode local (StoreKit configuration) transactions are not signed by Apple; test with sandbox."],
    [/purchase_token|google_package_name/, "Google Play needs google_package_name on the app (PATCH /v1/app) and a service account (PUT /v1/credentials/google_play)."],
    [/could not reach Apple|invalid store response/, "The store did not answer. Retry with backoff; nothing was changed."],
    [/invalid JSON body|JSON body required/, "Send a JSON body with 'content-type: application/json'."],
    [/unknown app|not found/, "Check the id/path. GET /v1/app lists this app's products and credentials."],
  ];
  app.use("/v1/*", async (c, next) => {
    await next();
    if (c.res.status < 400 || !c.res.headers.get("content-type")?.includes("application/json")) return;
    const body = await c.res.clone().json().catch(() => null) as { error?: unknown; hint?: unknown } | null;
    if (!body || typeof body.error !== "string" || body.hint) return;
    const text = `${body.error} ${(body as { detail?: string }).detail ?? ""}`;
    const hint = HINTS.find(([re]) => re.test(text))?.[1]
      ?? (c.res.status === 401 ? HINTS[0][1] : c.res.status === 403 ? HINTS[1][1] : c.res.status === 429 ? "Slow down and retry later." : undefined);
    if (hint) c.res = c.json({ ...body, hint }, c.res.status as 400);
  });
  // Work started after a response (webhook delivery). idle() lets tests and shutdown wait for it.
  const inflight = new Set<Promise<unknown>>();
  const background = (c: Context, p: Promise<unknown>) => {
    const tracked = p.catch((e) => console.error("background", e)).finally(() => inflight.delete(tracked));
    inflight.add(tracked);
    try {
      c.executionCtx.waitUntil(tracked); // Workers: keep the isolate alive after responding
    } catch {} // Node / app.request: no execution context, the promise just runs
  };
  const vault = createVault(credentialsKey);
  const googleClients = new Map<string, ReturnType<typeof googleClient>>(); // per app, keeps its OAuth token cache

  const googleFor = async (appId: string) => {
    const cached = googleClients.get(appId);
    if (cached) return cached;
    const v = await vault;
    const row = await db.prepare("SELECT iv, ciphertext, key_version FROM store_credentials WHERE app_id = ? AND store = 'google_play'").bind(appId).first<{ iv: string; ciphertext: string; key_version: number }>();
    // Missing config is not permanent: 500 keeps Pub/Sub redelivering until the credentials are uploaded.
    if (!v || !row) throw new Error(`google credentials not configured for ${appId}`);
    // Stored already validated (client_email + private_key only).
    const client = googleClient(JSON.parse(await v.decrypt(row, `${appId}|google_play`)) as ServiceAccount, f, now);
    googleClients.set(appId, client);
    return client;
  };

  /** Upsert plus the events it causes, as one batch-able list. Reads the current row once. */
  /** Outbound webhook for a purchase that changed owner (to the destination customer, as RevenueCat does). */
  const transferEvent = (appId: string, store: Store, purchaseId: string, from: string | null, to: string | null, source: string) => {
    const id = `transfer:${store}:${purchaseId}:${now()}`;
    return outbox(db, appId, id, "TRANSFER", JSON.stringify({ id, type: "TRANSFER", created_at: new Date(now()).toISOString(), app_id: appId, source, store,
      transferred_from: from, transferred_to: to, subscription_id: purchaseId }), now());
  };

  const applySub = async (appId: string, store: Store, sub: SubscriptionRow, source: Source, { revoked = false, linked = false } = {}) => {
    const before = await db.prepare("SELECT * FROM subscriptions WHERE app_id = ? AND store = ? AND original_tx_id = ?").bind(appId, store, sub.original_tx_id).first<Snap>();
    sub = withPeriod(before, sub);
    if (sub.app_user_id) { // a token the server issued (see /v1/identify) stands for its customer, whoever sent the purchase
      const m = await db.prepare("SELECT app_user_id FROM account_tokens WHERE app_id = ? AND token = ?").bind(appId, sub.app_user_id).first<{ app_user_id: string }>();
      if (m) sub = { ...sub, app_user_id: m.app_user_id };
    }
    const after = merge(before, sub, store, revoked, now());
    const steps = [upsertSubscription(db, appId, store, sub)];
    if (revoked) steps.push(revokeGoogle(appId, sub.original_tx_id));
    steps.push(...eventSteps(db, appId, store, before, after, source, now(), linked));
    return { steps, before };
  };

  /** Shared by the Apple webhook and reconciliation: verify, store once, apply. DB errors throw. */
  const ingestApple = async (appId: string, bundleId: string | null, signedPayload: unknown, source: "push" | "reconcile") => {
    let n;
    try {
      n = verifyNotification(signedPayload as string, apple);
    } catch {
      return "invalid" as const;
    }
    // A genuine Apple notification for someone else's app must not touch this one.
    if ((n.data ?? n.summary)?.bundleId !== bundleId) return "bundle_mismatch" as const;

    const key = [appId, n.notificationUUID];
    await db
      .prepare("INSERT INTO events (app_id, id, store, type, payload, received_at, source) VALUES (?, ?, 'app_store', ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(...key, n.notificationType, JSON.stringify(n, stripSigned), now(), source)
      .run();
    const ev = await db.prepare("SELECT processed FROM events WHERE app_id = ? AND id = ?").bind(...key).first<{ processed: number }>();
    if (ev?.processed) return "duplicate" as const;

    // Unknown or informational types (TEST, CONSUMPTION_REQUEST...) are stored and acknowledged, or Apple retries forever.
    const sub = appleToSubscription(n);
    const markDone = db.prepare("UPDATE events SET processed = 1 WHERE app_id = ? AND id = ?").bind(...key);
    await db.batch(sub ? [...(await applySub(appId, "app_store", sub, source)).steps, markDone] : [markDone]);
    return "processed" as const;
  };

  const revokeGoogle = (appId: string, token: string) =>
    db.prepare("UPDATE subscriptions SET revoked_at = COALESCE(revoked_at, ?) WHERE app_id = ? AND store = 'google_play' AND original_tx_id = ?").bind(now(), appId, token);

  /**
   * Refetches one purchase token from Google and returns the statements that apply it (acknowledging first if needed).
   * revoke: SUBSCRIPTION_REVOKED, always marks it revoked.
   * void: a refund/chargeback was seen; mark revoked only if Google says it no longer grants access
   *   (a refunded renewal can leave the subscription active, and Google says not to remove access early).
   */
  const refreshGoogle = async (appId: string, pkg: string, token: string, mode: "none" | "revoke" | "void", source: Source, userId?: string) => {
    const g = await googleFor(appId);
    const p = await g.subscription(pkg, token);
    const sub = googleToSubscription(p, token, now());
    if (sub && userId) sub.app_user_id ??= userId; // import: the purchase carried no account id
    if (!sub) return { steps: [] as Stmt[], sub: null, revoked: false, before: null };
    // Before marking processed: if this fails the caller errors out and the retry tries again.
    // Only while it still grants access: an expired purchase has nothing to save, and acknowledging it may fail forever.
    if (p.acknowledgementState === "ACKNOWLEDGEMENT_STATE_PENDING" && sub.status !== "expired" && sub.expires_at! > now())
      await g.acknowledge(pkg, sub.product_id, token);
    // Revocation is sticky, so a void only revokes on Google's terminal state. ON_HOLD or a just-lapsed expiry
    // can still recover on the same token; revoking then would lock out a user who later pays.
    const revoked = mode === "revoke" || (mode === "void" && p.subscriptionState === "SUBSCRIPTION_STATE_EXPIRED");
    const { steps, before } = await applySub(appId, "google_play", sub, source, { revoked, linked: !!p.linkedPurchaseToken });
    // Upgrade, downgrade or re-signup: the old token stops granting access once the new purchase has started
    // (DEFERRED mode sets startTime to when the replacement takes effect). Sticky: the upsert never touches replaced_at.
    // ponytail: if the old row doesn't exist yet (its notifications were lost), a later refetch inserts it unreplaced.
    if (p.linkedPurchaseToken && Date.parse(p.startTime) <= now())
      steps.push(db.prepare("UPDATE subscriptions SET replaced_at = COALESCE(replaced_at, ?) WHERE app_id = ? AND store = 'google_play' AND original_tx_id = ?")
        .bind(now(), appId, p.linkedPurchaseToken));
    return { steps, sub, revoked, before };
  };

  /** One-time product: fetch, acknowledge if new, apply. */
  const refreshGoogleProduct = async (appId: string, pkg: string, token: string, productId: string, source: Source, userId?: string) => {
    const g = await googleFor(appId);
    const p = await g.product(pkg, productId, token);
    const sub = googleProductToRow(p, token, productId, now());
    if (!sub) return [] as Stmt[];
    if (userId) sub.app_user_id ??= userId;
    if (p.acknowledgementState === 0) await g.acknowledgeProduct(pkg, sub.product_id, token); // before processed: a failure retries
    return (await applySub(appId, "google_play", sub, source)).steps;
  };

  /** Refund or revocation of a one-time purchase: revokes the stored row without a refetch (a refunded purchase may
   *  no longer read as purchased). Unknown token: nothing to do. */
  const revokeStoredGoogle = async (appId: string, token: string, source: Source) => {
    const row = await db.prepare("SELECT * FROM subscriptions WHERE app_id = ? AND store = 'google_play' AND original_tx_id = ?").bind(appId, token).first<SubscriptionRow>();
    return row ? (await applySub(appId, "google_play", { ...row, signed_date: now() }, source, { revoked: true })).steps : [];
  };

  /** Get All Subscription Statuses → statements, same mapping as a notification carrying that state.
   *  Apple signs each response when it is served, so its signedDate orders it after older notifications. */
  const appleStatusSteps = async (appId: string, res: StatusResponse, source: Source, userId?: string) => {
    const out: { steps: Stmt[]; sub: SubscriptionRow; before: Snap | null }[] = [];
    for (const group of res.data ?? []) for (const last of group.lastTransactions ?? []) {
      if (!last.signedTransactionInfo) continue;
      let transactionInfo, renewalInfo;
      try {
        transactionInfo = verifyAppleJws(last.signedTransactionInfo, apple);
        renewalInfo = last.signedRenewalInfo ? verifyAppleJws(last.signedRenewalInfo, apple) : undefined;
      } catch {
        return "invalid" as const;
      }
      const sub = appleToSubscription({ notificationType: "IMPORT", signedDate: transactionInfo.signedDate ?? now(),
        data: { status: last.status, transactionInfo, renewalInfo, environment: res.environment, bundleId: res.bundleId } });
      if (!sub) continue;
      if (userId) sub.app_user_id ??= userId;
      out.push({ ...(await applySub(appId, "app_store", sub, source)), sub });
    }
    return out;
  };

  const saveReconcileState = (appId: string, store: string, r: { complete: boolean; error: string | null; recovered: number }, runStart: number) =>
    db
      .prepare(`INSERT INTO reconcile_state (app_id, store, cursor, last_run_at, last_error, recovered_total) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (app_id, store) DO UPDATE SET cursor = COALESCE(excluded.cursor, reconcile_state.cursor),
          last_run_at = excluded.last_run_at, last_error = excluded.last_error,
          recovered_total = reconcile_state.recovered_total + excluded.recovered_total`)
      .bind(appId, store, r.complete ? runStart : null, runStart, r.error, r.recovered)
      .run();

  /**
   * Google has no "failed deliveries" history, so reconciliation is:
   *  1. Voided purchases since the cursor (minus 1 day overlap, max 30 days): refetch tokens we know, void semantics.
   *  2. Refresh rows near or just past expiry, oldest refetch first: catches a missed RENEWED (user would lose
   *     access they paid for) and missed cancellations/holds. Each refresh bumps signed_date, so rows rotate.
   * "recovered" counts rows whose access flipped or that got revoked (not mere expiry extensions, e.g. grace).
   * ponytail: each refresh is one outbound fetch; Workers also caps subrequests per invocation, so keep the budget small on free.
   */
  const reconcileGoogle = async (appId: string) => {
    const appRow = await db.prepare("SELECT google_package_name FROM apps WHERE id = ?").bind(appId).first<{ google_package_name: string | null }>();
    const hasCred = await db.prepare("SELECT 1 FROM store_credentials WHERE app_id = ? AND store = 'google_play'").bind(appId).first();
    if (!appRow?.google_package_name || !hasCred || !(await vault)) return { skipped: "needs google_package_name, Google Play credentials and CREDENTIALS_KEY" };
    const pkg = appRow.google_package_name;
    const state = await db.prepare("SELECT cursor FROM reconcile_state WHERE app_id = ? AND store = 'google_play'").bind(appId).first<{ cursor: number | null }>();
    const runStart = now();
    const result = { recovered: 0, refreshed: 0, voids_seen: 0, complete: true, error: null as string | null };
    let budget = reconcileBudget;
    const grants = (r: { expires_at: number | null; revoked: boolean } | null) => !!r && !r.revoked && (r.expires_at === null || r.expires_at > now());
    const refresh = async (token: string, mode: "none" | "void") => {
      try {
        const r = await refreshGoogle(appId, pkg, token, mode, "reconcile");
        if (r.steps.length) await db.batch(r.steps);
        const before = r.before && { expires_at: r.before.expires_at, revoked: r.before.revoked_at !== null };
        const after = r.sub && { expires_at: r.sub.expires_at, revoked: !!before?.revoked || r.revoked };
        if (after && (grants(before) !== grants(after) || (after.revoked && !before?.revoked))) result.recovered++;
      } catch (e) {
        if (!(e instanceof PermanentError)) throw e;
        // Unknown to Google now: just move it to the back of the rotation.
        await db.prepare("UPDATE subscriptions SET signed_date = ? WHERE app_id = ? AND store = 'google_play' AND original_tx_id = ?").bind(now(), appId, token).run();
      }
      result.refreshed++;
    };
    try {
      // 1. Voided purchases.
      const startTime = Math.max(runStart - 30 * DAY + 60_000, (state?.cursor ?? runStart - 30 * DAY) - DAY);
      let pageToken: string | undefined;
      scan: do {
        const page = await (await googleFor(appId)).voided(pkg, startTime, runStart, pageToken);
        const tokens = [...new Set((page.voidedPurchases ?? []).map((v) => v.purchaseToken).filter(Boolean))];
        result.voids_seen += tokens.length;
        // Only purchases we track and haven't marked revoked. One-time ones (expires_at NULL: see googleProductToRow)
        // are revoked from the stored row; they would 404 on subscriptionsv2.
        const todo: string[] = [];
        for (let i = 0; i < tokens.length; i += 90) {
          const chunk = tokens.slice(i, i + 90);
          const { results } = await db
            .prepare(`SELECT original_tx_id, expires_at IS NULL AS once FROM subscriptions WHERE app_id = ? AND store = 'google_play' AND revoked_at IS NULL AND replaced_at IS NULL AND original_tx_id IN (${chunk.map(() => "?").join(", ")})`)
            .bind(appId, ...chunk)
            .all<{ original_tx_id: string; once: number }>();
          for (const r of results) {
            if (!r.once) { todo.push(r.original_tx_id); continue; }
            await db.batch(await revokeStoredGoogle(appId, r.original_tx_id, "reconcile"));
            result.recovered++;
          }
        }
        for (const token of todo) {
          if (budget-- <= 0) {
            result.complete = false;
            break scan;
          }
          await refresh(token, "void");
        }
        pageToken = page.tokenPagination?.nextPageToken;
      } while (pageToken);

      // 2. Rotation over rows around their expiry (also when the void scan ran out of budget: budget is shared).
      const { results: due } = await db
        // status 'expired' is Google's terminal state on this token: never comes back, don't spend budget on it.
        .prepare(`SELECT original_tx_id FROM subscriptions WHERE app_id = ? AND store = 'google_play' AND revoked_at IS NULL
          AND replaced_at IS NULL AND status != 'expired' AND expires_at BETWEEN ? AND ? ORDER BY signed_date LIMIT ?`)
        .bind(appId, runStart - 30 * DAY, runStart + DAY, Math.max(budget, 0))
        .all<{ original_tx_id: string }>();
      for (const { original_tx_id } of due) await refresh(original_tx_id, "none");
    } catch (e) {
      result.complete = false;
      result.error = (e as Error).message;
    }
    await saveReconcileState(appId, "google_play", result, runStart);
    return result;
  };

  /**
   * Replays Apple's notification history (failures only) for one app, both environments.
   * The cursor only advances when every page was read and verified; otherwise the next run repeats the window,
   * and already-processed notifications are skipped before verification (D1 read, no CPU-heavy JWS work).
   */
  const reconcileApple = async (appId: string) => {
    const appRow = await db.prepare("SELECT apple_bundle_id FROM apps WHERE id = ?").bind(appId).first<{ apple_bundle_id: string | null }>();
    const cred = await db.prepare("SELECT iv, ciphertext, key_version FROM store_credentials WHERE app_id = ? AND store = 'app_store'").bind(appId).first<{ iv: string; ciphertext: string; key_version: number }>();
    const v = await vault;
    if (!appRow?.apple_bundle_id || !cred || !v) return { skipped: "needs apple_bundle_id, App Store credentials and CREDENTIALS_KEY" };
    const state = await db.prepare("SELECT cursor FROM reconcile_state WHERE app_id = ? AND store = 'app_store'").bind(appId).first<{ cursor: number | null }>();

    const runStart = now();
    const startDate = Math.max(runStart - APPLE_HISTORY_MAX, (state?.cursor ?? runStart - RECONCILE_BACKFILL + RECONCILE_OVERLAP) - RECONCILE_OVERLAP);
    const result = { recovered: 0, already_had: 0, invalid: 0, refreshed: 0, complete: true, error: null as string | null };
    let budget = reconcileBudget;
    let api: ReturnType<typeof appleApiClient> | undefined;
    try {
      api = appleApiClient(JSON.parse(await v.decrypt(cred, `${appId}|app_store`)) as AppleApiCredentials, appRow.apple_bundle_id, f, now);
    } catch (e) {
      result.complete = false;
      result.error = (e as Error).message;
    }
    // One try per environment: an error in Production (seen: a 401 for a test app just created and never released)
    // must not stop the Sandbox scan. Any failure keeps the cursor (complete = false), so both repeat next run.
    // ponytail: a single cursor for both environments; a Production that always fails re-reads the Sandbox window every
    // run (already-processed items cost one D1 lookup per page). Per-environment cursors if that ever matters.
    if (api) scan: for (const env of ["Production", "Sandbox"] as AppleEnvironment[]) {
      try {
        let token: string | undefined;
        do {
          // First run (no cursor yet): full history, so an app migrating from another provider gets the last 30 days.
          // Afterwards only failed deliveries: the rest already reached our webhook.
          const page = await api.history(env, { startDate, endDate: runStart, onlyFailures: state?.cursor != null }, token);
          const items = page.notificationHistory ?? [];
          // One lookup per page, not per item: Workers caps D1 queries per invocation, and a big backlog would
          // otherwise fail at the same point on every run. Chunks stay under D1's bound-parameter limit.
          // ponytail: a backlog larger than the pages one invocation can walk still never completes;
          // persist paginationToken + a fixed scan end date in reconcile_state if that ever happens.
          const uuids = items.map((i) => (i.signedPayload ? peekUuid(i.signedPayload) : null)).filter((u): u is string => !!u);
          const done = new Set<string>();
          for (let i = 0; i < uuids.length; i += 90) {
            const chunk = uuids.slice(i, i + 90);
            const { results } = await db
              .prepare(`SELECT id FROM events WHERE app_id = ? AND processed = 1 AND id IN (${chunk.map(() => "?").join(", ")})`)
              .bind(appId, ...chunk)
              .all<{ id: string }>();
            for (const r of results) done.add(r.id);
          }
          for (const { signedPayload } of items) {
            const uuid = signedPayload ? peekUuid(signedPayload) : null;
            if (uuid && done.has(uuid)) {
              result.already_had++;
              continue;
            }
            if (budget-- <= 0) {
              result.complete = false; // rest rolls into the next run; cursor stays
              break scan;
            }
            const r = await ingestApple(appId, appRow.apple_bundle_id, signedPayload, "reconcile");
            if (r === "processed") result.recovered++;
            else if (r === "duplicate") result.already_had++;
            else result.invalid++;
          }
          token = page.hasMore ? page.paginationToken : undefined;
        } while (token);
      } catch (e) {
        result.complete = false;
        result.error = [result.error, (e as Error).message].filter(Boolean).join("; ");
      }
    }
    // 2. Status of each subscription around its expiry, least recently checked first: catches a renewal, expiry,
    //    billing retry, refund or resubscription (same originalTransactionId) whose notification Apple never delivered
    //    and isn't in the failure history. checked_at only rotates: signed_date stays Apple's, so a late notification
    //    still applies. Lifetime rows (NULL expiry) never qualify. Own try: a status error never holds back the
    //    history cursor (complete stays as the scan left it).
    try {
      if (!api) throw new Error("no api");
      const { results: due } = await db
        .prepare(`SELECT original_tx_id, environment FROM subscriptions WHERE app_id = ? AND store = 'app_store' AND revoked_at IS NULL
          AND expires_at BETWEEN ? AND ? ORDER BY COALESCE(checked_at, 0) LIMIT ?`)
        .bind(appId, runStart - 30 * DAY, runStart + DAY, Math.max(budget, 0))
        .all<{ original_tx_id: string; environment: string }>();
      const grants = (r: { expires_at: number | null; grace_expires_at: number | null; revoked_at: number | null } | null) =>
        !!r && !r.revoked_at && (r.expires_at === null || Math.max(r.expires_at, r.grace_expires_at ?? 0) > now());
      for (const { original_tx_id, environment } of due) {
        const res = await api.statuses(environment === "Sandbox" ? "Sandbox" : "Production", original_tx_id);
        const applied = res && res.bundleId === appRow.apple_bundle_id ? await appleStatusSteps(appId, res, "reconcile") : [];
        const checked = db.prepare("UPDATE subscriptions SET checked_at = ? WHERE app_id = ? AND store = 'app_store' AND original_tx_id = ?").bind(now(), appId, original_tx_id);
        if (applied === "invalid") result.invalid++;
        await db.batch([...(applied === "invalid" ? [] : applied.flatMap((a) => a.steps)), checked]);
        result.refreshed++;
        if (applied !== "invalid") for (const a of applied) if (grants(a.before) !== grants(a.sub) || (a.sub.revoked_at && !a.before?.revoked_at)) result.recovered++;
      }
    } catch (e) {
      result.error ??= (e as Error).message;
    }
    await saveReconcileState(appId, "app_store", result, runStart);
    return result;
  };

  /**
   * Cron / timer entry: every app and store with credentials; one app failing never stops the others.
   * ponytail: all apps share one invocation's CPU, D1 and subrequest limits; fan out with Queues (paid plan) when tenants grow.
   */
  const reconcileAll = async () => {
    const { results } = await db.prepare("SELECT app_id, store FROM store_credentials WHERE store IN ('app_store', 'google_play') ORDER BY app_id, store").all<{ app_id: string; store: string }>();
    const out: Record<string, Record<string, unknown>> = {};
    for (const { app_id, store } of results) {
      try {
        (out[app_id] ??= {})[store] = await (store === "app_store" ? reconcileApple(app_id) : reconcileGoogle(app_id));
      } catch (e) {
        (out[app_id] ??= {})[store] = { error: (e as Error).message };
      }
    }
    await sweepExpirations().catch((e) => console.error("sweep", e));
    await snapshotDaily().catch((e) => console.error("snapshot", e));
    await deliverWebhooks().catch((e) => console.error("webhooks", e));
    return out;
  };

  /**
   * Access ends at read time, so a lapse with no notification writes nothing: this finds deadlines crossed in the
   * last 2 days and queues EXPIRATION (deterministic id: repeats and a matching notification are no-ops).
   * Also prunes webhook rows older than 30 days, which stays above the 2-day window.
   * ponytail: scans subscriptions without an index on the deadline; add one when the table is large.
   */
  // ponytail: transitions() ignores the margin, so it never emits EXPIRATION for a margin row; the sweep covers it.
  const sweepExpirations = async () => {
    const t = now();
    const { results } = await db
      .prepare(`SELECT s.* FROM subscriptions s JOIN apps a ON a.id = s.app_id WHERE s.revoked_at IS NULL AND s.replaced_at IS NULL AND s.expires_at IS NOT NULL
        AND MAX(s.expires_at, COALESCE(s.grace_expires_at, 0))
          + CASE WHEN s.auto_renew = 1 AND s.status = 'active' THEN a.renewal_margin_hours * 3600000 ELSE 0 END BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM subscription_events w WHERE w.app_id = s.app_id
          AND w.id = s.store || ':' || s.original_tx_id || ':EXPIRATION:' || MAX(s.expires_at, COALESCE(s.grace_expires_at, 0)))
        LIMIT 500`)
      // Window covers the longest margin: a store EXPIRED arriving mid-margin drops the margin term, leaving the raw
      // (older) deadline, and the notification path doesn't announce it either.
      .bind(t - 2 * DAY - MAX_RENEWAL_MARGIN_HOURS * 3_600_000, t)
      .all<Snap & { app_id: string; store: Store }>();
    // Lifecycle row for every app (charts); webhook row only if the app has a webhook (outbox checks).
    const steps = results.flatMap((s) => {
      const id = expirationId(s.store, s);
      return [outbox(db, s.app_id, id, "EXPIRATION", payload(id, "EXPIRATION", s.app_id, s.store, s, "sweep", deadline(s)), t),
        lifecycle(db, s.app_id, s.store, s, id, "EXPIRATION", deadline(s), "sweep")];
    });
    steps.push(db.prepare("DELETE FROM webhook_events WHERE created_at < ? AND next_attempt_at IS NULL").bind(t - 30 * DAY));
    await db.batch(steps);
  };

  /** Today's metrics, once per app per UTC day (the cron runs hourly: later runs find the row and skip the scan). */
  const snapshotDaily = async () => {
    const t = now();
    const day = new Date(t).toISOString().slice(0, 10);
    const { results: apps } = await db.prepare("SELECT id FROM apps WHERE NOT EXISTS (SELECT 1 FROM daily_metrics d WHERE d.app_id = apps.id AND d.day = ?)")
      .bind(day).all<{ id: string }>();
    for (const { id } of apps) {
      const m = computeMetrics(await viewRows(id), t);
      await db.prepare("INSERT OR IGNORE INTO daily_metrics (app_id, day, data) VALUES (?, ?, ?)").bind(id, day, JSON.stringify(m)).run();
    }
  };
  const viewRows = async (appId: string) => (await db
    .prepare("SELECT s.*, a.google_package_name, a.renewal_margin_hours FROM subscriptions s JOIN apps a ON a.id = s.app_id WHERE s.app_id = ?")
    .bind(appId).all<ViewRow>()).results;

  /**
   * Sends due webhook events (all apps, or one). Rows are claimed first (next_attempt_at pushed 5 min ahead),
   * so two concurrent runs never send the same event, and a crash mid-send just retries later.
   * At least once, unordered: consumers dedupe by event id.
   */
  const deliverWebhooks = async (appId?: string, limit = 25) => {
    const t = now();
    const { results } = await db
      .prepare(`UPDATE webhook_events SET next_attempt_at = ? WHERE rowid IN (SELECT rowid FROM webhook_events
        WHERE next_attempt_at <= ? AND (? IS NULL OR app_id = ?) ORDER BY next_attempt_at LIMIT ?) RETURNING app_id, id, payload, attempts`)
      .bind(t + 5 * 60_000, t, appId ?? null, appId ?? null, limit)
      .all<{ app_id: string; id: string; payload: string; attempts: number }>();
    if (!results.length) return { sent: 0, failed: 0 };
    const v = await vault;
    const targets = new Map<string, Promise<{ url: string; secret: string } | null>>();
    const target = (id: string) => {
      if (!targets.has(id)) targets.set(id, (async () => {
        const app = await db.prepare("SELECT webhook_url FROM apps WHERE id = ?").bind(id).first<{ webhook_url: string | null }>();
        const cred = await db.prepare("SELECT iv, ciphertext, key_version FROM store_credentials WHERE app_id = ? AND store = 'webhook'").bind(id).first<{ iv: string; ciphertext: string; key_version: number }>();
        return app?.webhook_url && cred && v ? { url: app.webhook_url, secret: await v.decrypt(cred, `${id}|webhook`) } : null;
      })());
      return targets.get(id)!;
    };
    let sent = 0, failed = 0;
    const updates: Stmt[] = [];
    for (const e of results) {
      let error: string | null = null;
      const to = await target(e.app_id);
      if (!to) error = "webhook not configured";
      else {
        try {
          const r = await f(to.url, {
            method: "POST", body: e.payload, redirect: "manual", signal: AbortSignal.timeout(10_000),
            headers: { "content-type": "application/json", "webhook-id": e.id, "webhook-signature": await sign(to.secret, e.payload, t) },
          });
          await r.body?.cancel(); // never read the receiver's body
          if (r.status < 200 || r.status > 299) error = `HTTP ${r.status}`;
        } catch (err) {
          error = (err as Error).message.slice(0, 200);
        }
      }
      const attempts = e.attempts + 1;
      if (error === null) sent++;
      else failed++;
      updates.push(error === null
        ? db.prepare("UPDATE webhook_events SET attempts = ?, delivered_at = ?, next_attempt_at = NULL, last_error = NULL WHERE app_id = ? AND id = ?").bind(attempts, t, e.app_id, e.id)
        : db.prepare("UPDATE webhook_events SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE app_id = ? AND id = ?")
          .bind(attempts, to ? nextAttempt(attempts, t) : null, error, e.app_id, e.id));
    }
    await db.batch(updates);
    return { sent, failed };
  };

  /** Resolves the API key; tenant scope always comes from the key, never from the URL or body. */
  const keyAuth = async (c: Context, kinds: ("pk" | "sk")[]) => {
    const token = bearer(c);
    const row = /^(pk|sk)_/.test(token)
      ? await db.prepare("SELECT app_id, kind, hash FROM api_keys WHERE hash = ?").bind(await sha256hex(token)).first<{ app_id: string; kind: "pk" | "sk"; hash: string }>()
      : null;
    if (!row) return c.json({ error: "invalid api key" }, 401);
    if (!kinds.includes(row.kind)) return c.json({ error: "this endpoint needs a secret key (sk_)" }, 403);
    return row;
  };

  // ---- Operator: create apps. In the cloud only we hold this token; tenant signup comes with the dashboard.
  const adminHash = adminToken && adminToken.length >= 32 ? sha256hex(adminToken) : null;
  app.use("/v1/admin/*", async (c, next) => {
    if (!adminHash) return c.json({ error: "not found" }, 404);
    // Compare digests, not raw strings: no timing oracle on the secret.
    if ((await sha256hex(bearer(c))) !== (await adminHash)) return c.json({ error: "invalid admin token" }, 401);
    await next();
  });

  app.post("/v1/admin/apps", async (c) => {
    const b = await jsonBody(c);
    const name = typeof b?.name === "string" ? b.name.trim() : "";
    const bundle = b?.apple_bundle_id ?? null;
    if (!name || name.length > 100) return c.json({ error: "name is required (max 100 chars)" }, 400);
    if (bundle !== null && !(typeof bundle === "string" && BUNDLE_ID.test(bundle))) return c.json({ error: "invalid apple_bundle_id" }, 400);
    const id = `app_${Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString("base64url")}`;
    const keys = { public: newKey("pk"), secret: newKey("sk") };
    const t = now();
    const addKey = async (k: string, kind: string) =>
      db.prepare("INSERT INTO api_keys (hash, app_id, kind, created_at) VALUES (?, ?, ?, ?)").bind(await sha256hex(k), id, kind, t);
    await db.batch([
      db.prepare("INSERT INTO apps (id, name, apple_bundle_id, created_at) VALUES (?, ?, ?, ?)").bind(id, name, bundle, t),
      await addKey(keys.public, "pk"),
      await addKey(keys.secret, "sk"),
    ]);
    // Keys are shown once; only their hashes are stored.
    return c.json({ app: { id, name, apple_bundle_id: bundle }, keys }, 201);
  });

  app.get("/v1/admin/apps", async (c) => {
    const { results } = await db.prepare("SELECT id, name, apple_bundle_id, created_at FROM apps ORDER BY created_at").all();
    return c.json({ apps: results });
  });

  // ---- App management with the app's secret key.
  app.get("/v1/app", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const appRow = await db.prepare("SELECT id, name, apple_bundle_id, google_package_name, google_push_token, renewal_margin_hours, transfer_policy FROM apps WHERE id = ?").bind(a.app_id).first<Record<string, string | null>>();
    const { results } = await db.prepare("SELECT store, product_id, entitlement FROM products WHERE app_id = ? ORDER BY store, product_id").bind(a.app_id).all();
    const creds = await db.prepare("SELECT store, label, updated_at FROM store_credentials WHERE app_id = ?").bind(a.app_id).all();
    const { google_push_token, ...info } = appRow!;
    return c.json({
      app: { ...info, google_push_path: google_push_token ? `/v1/google/${info.id}/notifications?token=${google_push_token}` : null },
      products: results,
      credentials: creds.results, // labels only; secrets never leave the vault
      reconcile: (await db.prepare("SELECT store, cursor, last_run_at, last_error, recovered_total FROM reconcile_state WHERE app_id = ?").bind(a.app_id).all()).results,
    });
  });

  /** Is this app wired up? One call for a person or an agent to know what is missing and how to fix it. */
  app.get("/v1/check", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const row = (await db.prepare("SELECT id, apple_bundle_id, google_package_name FROM apps WHERE id = ?").bind(a.app_id).first<{ id: string; apple_bundle_id: string | null; google_package_name: string | null }>())!;
    const n = async (sql: string, ...more: unknown[]) => (await db.prepare(sql).bind(a.app_id, ...more).first<{ n: number }>())!.n;
    const has = new Set(((await db.prepare("SELECT store FROM store_credentials WHERE app_id = ?").bind(a.app_id).all<{ store: string }>()).results).map((r) => r.store));
    const origin = new URL(c.req.url).origin;
    type Check = { id: string; status: "ok" | "missing" | "recommended"; fix?: string };
    const checks: Check[] = [];
    const add = (id: string, ok: boolean, level: "missing" | "recommended", fix: string) => checks.push({ id, status: ok ? "ok" : level, ...(ok ? {} : { fix }) });
    const apple = !!(row.apple_bundle_id || has.has("app_store")), google = !!(row.google_package_name || has.has("google_play"));
    add("server.credentials_key", !!credentialsKey, "missing", "The server operator must set CREDENTIALS_KEY (32 random bytes, base64url).");
    add("store", apple || google, "missing", "Configure a store: PATCH /v1/app {\"apple_bundle_id\":\"com.example.app\"} and/or {\"google_package_name\":\"com.example.app\"}.");
    add("products", (await n("SELECT COUNT(*) AS n FROM products WHERE app_id = ?")) > 0, "missing", "Map a store product to an entitlement: PUT /v1/products/{app_store|google_play}/{productId} {\"entitlements\":[\"pro\"]}.");
    add("keys.public", (await n("SELECT COUNT(*) AS n FROM api_keys WHERE app_id = ? AND kind = 'pk'")) > 0, "missing", "Create the key the SDK ships with: POST /v1/keys {\"kind\":\"pk\"}.");
    if (apple) {
      add("app_store.bundle_id", !!row.apple_bundle_id, "missing", "PATCH /v1/app {\"apple_bundle_id\":\"com.example.app\"}.");
      add("app_store.credentials", has.has("app_store"), "recommended", "Without them purchases are trusted as the device sent them (signature checked, no freshness check) and reconciliation cannot run. A person uploads the .p8: PUT /v1/credentials/app_store {key_id, issuer_id, private_key}.");
      add("app_store.notifications", (await n("SELECT COUNT(*) AS n FROM events WHERE app_id = ? AND store = 'app_store' AND source = 'push'")) > 0, "recommended",
        `Set this URL in App Store Connect (App Information > App Store Server Notifications, production): ${origin}/v1/apple/${row.id}/notifications . No notification has arrived yet.`);
    }
    if (google) {
      add("google_play.package_name", !!row.google_package_name, "missing", "PATCH /v1/app {\"google_package_name\":\"com.example.app\"}.");
      add("google_play.credentials", has.has("google_play"), "recommended", "A person creates a service account in Google Cloud and uploads its JSON: PUT /v1/credentials/google_play.");
      add("google_play.notifications", (await n("SELECT COUNT(*) AS n FROM events WHERE app_id = ? AND store = 'google_play' AND source = 'push'")) > 0, "recommended",
        "Point a Pub/Sub push subscription at the path in GET /v1/app (app.google_push_path). No notification has arrived yet.");
    }
    add("reconcile", (await n("SELECT COUNT(*) AS n FROM reconcile_state WHERE app_id = ? AND last_error IS NOT NULL")) === 0, "recommended", "The last reconciliation failed: see reconcile[].last_error in GET /v1/app.");
    add("sdk.first_purchase", (await n("SELECT COUNT(*) AS n FROM apps WHERE id = ? AND sdk_purchase_at IS NOT NULL")) > 0
      || (await n("SELECT COUNT(*) AS n FROM subscription_events WHERE app_id = ? AND source = 'sdk'")) > 0, "recommended", "The SDK has not registered a purchase yet: buy in sandbox from the app (the SDK calls POST /v1/purchases).");
    return c.json({ ok: checks.every((k) => k.status !== "missing"), checks });
  });

  app.patch("/v1/app", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const b = await jsonBody(c);
    if (!b) return c.json({ error: "invalid JSON body" }, 400);
    if ("name" in b && !(typeof b.name === "string" && b.name.trim() && b.name.length <= 100)) return c.json({ error: "invalid name" }, 400);
    if ("apple_bundle_id" in b && b.apple_bundle_id !== null && !(typeof b.apple_bundle_id === "string" && BUNDLE_ID.test(b.apple_bundle_id))) return c.json({ error: "invalid apple_bundle_id" }, 400);
    if ("renewal_margin_hours" in b && !(Number.isInteger(b.renewal_margin_hours) && b.renewal_margin_hours >= 0 && b.renewal_margin_hours <= MAX_RENEWAL_MARGIN_HOURS))
      return c.json({ error: `renewal_margin_hours must be an integer from 0 to ${MAX_RENEWAL_MARGIN_HOURS}` }, 400);
    if ("transfer_policy" in b && !["transfer", "keep"].includes(b.transfer_policy)) return c.json({ error: "transfer_policy: transfer | keep" }, 400);
    if ("google_package_name" in b && b.google_package_name !== null && !(typeof b.google_package_name === "string" && b.google_package_name.length <= 255 && PACKAGE_NAME.test(b.google_package_name))) return c.json({ error: "invalid google_package_name" }, 400);
    await db
      .prepare(`UPDATE apps SET name = COALESCE(?, name),
        apple_bundle_id = CASE WHEN ? THEN ? ELSE apple_bundle_id END,
        google_package_name = CASE WHEN ? THEN ? ELSE google_package_name END,
        renewal_margin_hours = COALESCE(?, renewal_margin_hours), transfer_policy = COALESCE(?, transfer_policy) WHERE id = ?`)
      .bind("name" in b ? b.name.trim() : null, "apple_bundle_id" in b ? 1 : 0, b.apple_bundle_id ?? null,
        "google_package_name" in b ? 1 : 0, b.google_package_name ?? null, b.renewal_margin_hours ?? null, b.transfer_policy ?? null, a.app_id)
      .run();
    return c.json(await db.prepare("SELECT id, name, apple_bundle_id, google_package_name, renewal_margin_hours, transfer_policy FROM apps WHERE id = ?").bind(a.app_id).first());
  });

  /** Uploads the App Store Connect API key (.p8) used for reconciliation; encrypted at rest. */
  app.put("/v1/credentials/app_store", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const v = await vault;
    if (!v) return c.json({ error: "server has no CREDENTIALS_KEY configured" }, 503);
    const cred = parseAppleCredentials(await jsonBody(c));
    if (!cred || !(await importP8(cred.private_key).then(() => true, () => false)))
      return c.json({ error: "expected { key_id (10 chars), issuer_id (UUID), private_key (.p8 PEM, P-256) }" }, 400);
    const sealed = await v.encrypt(JSON.stringify(cred), `${a.app_id}|app_store`);
    await db
      .prepare(`INSERT INTO store_credentials (app_id, store, label, iv, ciphertext, key_version, updated_at) VALUES (?, 'app_store', ?, ?, ?, ?, ?)
        ON CONFLICT (app_id, store) DO UPDATE SET label = excluded.label, iv = excluded.iv, ciphertext = excluded.ciphertext,
          key_version = excluded.key_version, updated_at = excluded.updated_at`)
      .bind(a.app_id, cred.key_id, sealed.iv, sealed.ciphertext, sealed.key_version, now())
      .run();
    return c.json({ store: "app_store", label: cred.key_id });
  });

  /** Uploads the Google service-account JSON (encrypted at rest) and returns the Pub/Sub push path. */
  app.put("/v1/credentials/google_play", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const v = await vault;
    if (!v) return c.json({ error: "server has no CREDENTIALS_KEY configured" }, 503);
    if (Number(c.req.header("content-length") ?? 0) > 16_384) return c.json({ error: "body too large" }, 413);
    const sa = parseServiceAccount(await jsonBody(c));
    if (!sa || !(await importRsaKey(sa.private_key).then(() => true, () => false)))
      return c.json({ error: "expected a Google service account JSON (type, client_email, private_key)" }, 400);
    const sealed = await v.encrypt(JSON.stringify(sa), `${a.app_id}|google_play`);
    // ponytail: the push token is kept on re-upload (never rotates); add a rotate flag if one leaks.
    const pushToken = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    await db.batch([
      db.prepare(`INSERT INTO store_credentials (app_id, store, label, iv, ciphertext, key_version, updated_at) VALUES (?, 'google_play', ?, ?, ?, ?, ?)
        ON CONFLICT (app_id, store) DO UPDATE SET label = excluded.label, iv = excluded.iv, ciphertext = excluded.ciphertext,
          key_version = excluded.key_version, updated_at = excluded.updated_at`)
        .bind(a.app_id, sa.client_email, sealed.iv, sealed.ciphertext, sealed.key_version, now()),
      db.prepare("UPDATE apps SET google_push_token = COALESCE(google_push_token, ?) WHERE id = ?").bind(pushToken, a.app_id),
    ]);
    googleClients.delete(a.app_id);
    const row = await db.prepare("SELECT google_push_token FROM apps WHERE id = ?").bind(a.app_id).first<{ google_push_token: string }>();
    return c.json({ store: "google_play", label: sa.client_email, google_push_path: `/v1/google/${a.app_id}/notifications?token=${row!.google_push_token}` });
  });

  /** Replaces the entitlements a store product unlocks; [] removes it. Takes effect on the next read. */
  app.put("/v1/products/:store/:productId", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const { store, productId } = c.req.param();
    const ents = (await jsonBody(c))?.entitlements;
    if (!STORES.includes(store)) return c.json({ error: `store must be one of ${STORES.join(", ")}` }, 400);
    if (productId.length > 200) return c.json({ error: "product id too long" }, 400);
    if (!Array.isArray(ents) || ents.length > 20 || !ents.every((e) => typeof e === "string" && ENTITLEMENT.test(e)))
      return c.json({ error: "entitlements must be an array of up to 20 ids matching [A-Za-z0-9_.-]{1,64}" }, 400);
    const unique = [...new Set(ents as string[])];
    await db.batch([
      db.prepare("DELETE FROM products WHERE app_id = ? AND store = ? AND product_id = ?").bind(a.app_id, store, productId),
      ...unique.map((e) => db.prepare("INSERT INTO products (app_id, store, product_id, entitlement) VALUES (?, ?, ?, ?)").bind(a.app_id, store, productId, e)),
    ]);
    return c.json({ store, product_id: productId, entitlements: unique });
  });

  // Rotation: create the new key, deploy it, then delete the old one by sending it.
  app.post("/v1/keys", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const kind = (await jsonBody(c))?.kind;
    if (kind !== "pk" && kind !== "sk") return c.json({ error: "kind must be pk or sk" }, 400);
    const key = newKey(kind);
    await db.prepare("INSERT INTO api_keys (hash, app_id, kind, created_at) VALUES (?, ?, ?, ?)").bind(await sha256hex(key), a.app_id, kind, now()).run();
    return c.json({ key }, 201);
  });

  app.delete("/v1/keys", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const key = (await jsonBody(c))?.key;
    if (typeof key !== "string") return c.json({ error: "key is required" }, 400);
    const hash = await sha256hex(key);
    // Never lock yourself out: the key making the request cannot delete itself.
    if (hash === a.hash) return c.json({ error: "cannot delete the key used for this request" }, 400);
    const gone = await db.prepare("DELETE FROM api_keys WHERE hash = ? AND app_id = ? RETURNING hash").bind(hash, a.app_id).first();
    return gone ? c.json({ ok: true }) : c.json({ error: "key not found" }, 404);
  });

  app.post("/v1/apple/:appId/notifications", async (c) => {
    const appId = c.req.param("appId");
    const row = await db.prepare("SELECT apple_bundle_id FROM apps WHERE id = ?").bind(appId).first<{ apple_bundle_id: string | null }>();
    if (!row) return c.json({ error: "unknown app" }, 404);

    const r = await ingestApple(appId, row.apple_bundle_id, (await jsonBody(c))?.signedPayload, "push");
    if (r === "invalid") return c.json({ error: "invalid signature or payload" }, 400);
    if (r === "bundle_mismatch") return c.json({ error: "bundle id does not match app" }, 400);
    if (r === "processed") background(c, deliverWebhooks(appId)); // after answering Apple, never before
    return c.json(r === "duplicate" ? { ok: true, duplicate: true } : { ok: true });
  });

  /**
   * Imports existing subscribers (migration): each item is a store purchase id we fetch from the store itself, so
   * nothing imported is taken on trust. app_user_id applies only when the purchase carries none (appAccountToken /
   * obfuscatedAccountId). Max 20 items per call (outbound requests and CPU per invocation); clients loop.
   * Idempotent: re-importing applies the same state, and older data never overwrites newer (signed_date guard).
   */
  app.post("/v1/import", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const items = (await jsonBody(c))?.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 20 || !items.every((i) =>
      i && STORES.includes(i.store) && typeof i.id === "string" && i.id.length > 0 && i.id.length <= 1000
      && (i.app_user_id === undefined || (typeof i.app_user_id === "string" && i.app_user_id.length <= 200))))
      return c.json({ error: "items: 1-20 of { store: app_store | google_play, id, app_user_id? }" }, 400);
    const appRow = await db.prepare("SELECT apple_bundle_id, google_package_name FROM apps WHERE id = ?").bind(a.app_id).first<{ apple_bundle_id: string | null; google_package_name: string | null }>();
    const v = await vault;
    const appleCred = await db.prepare("SELECT iv, ciphertext, key_version FROM store_credentials WHERE app_id = ? AND store = 'app_store'").bind(a.app_id).first<{ iv: string; ciphertext: string; key_version: number }>();
    const api = v && appleCred && appRow?.apple_bundle_id
      ? appleApiClient(JSON.parse(await v.decrypt(appleCred, `${a.app_id}|app_store`)) as AppleApiCredentials, appRow.apple_bundle_id, f, now)
      : null;

    const importApple = async (id: string, userId?: string) => {
      if (!api) return "skipped: needs apple_bundle_id, App Store credentials and CREDENTIALS_KEY";
      const res = (await api.statuses("Production", id)) ?? (await api.statuses("Sandbox", id));
      if (res && res.bundleId !== appRow!.apple_bundle_id) return "bundle_mismatch";
      if (!res?.data?.some((g) => g.lastTransactions?.length)) {
        // Statuses only covers auto-renewables: lifetime / non-renewing purchases come from the transaction itself.
        const t = (await api.transaction("Production", id)) ?? (await api.transaction("Sandbox", id));
        if (!t?.signedTransactionInfo) return "not_found";
        let transactionInfo;
        try {
          transactionInfo = verifyAppleJws(t.signedTransactionInfo, apple);
        } catch {
          return "invalid";
        }
        if (transactionInfo.bundleId !== appRow!.apple_bundle_id) return "bundle_mismatch";
        const sub = appleToSubscription({ notificationType: "IMPORT", signedDate: transactionInfo.signedDate ?? now(),
          data: { transactionInfo, environment: transactionInfo.environment, bundleId: transactionInfo.bundleId } });
        if (!sub) return "not_tracked"; // consumables
        if (userId) sub.app_user_id ??= userId;
        await db.batch((await applySub(a.app_id, "app_store", sub, "import")).steps);
        return "imported";
      }
      const applied = await appleStatusSteps(a.app_id, res!, "import", userId);
      if (applied === "invalid") return "invalid";
      const steps = applied.flatMap((x) => x.steps);
      if (!steps.length) return "not_found";
      await db.batch(steps);
      return "imported";
    };
    const importGoogle = async (id: string, userId?: string) => {
      if (!appRow?.google_package_name) return "skipped: needs google_package_name and Google Play credentials";
      try {
        const r = await refreshGoogle(a.app_id, appRow.google_package_name, id, "none", "import", userId);
        if (!r.steps.length) return "not_found";
        await db.batch(r.steps);
        return "imported";
      } catch (e) {
        if (e instanceof PermanentError) return "not_found";
        // 400: not a purchase token (e.g. an order id GPA.…); retrying never helps.
        if (/: 400\b/.test((e as Error).message)) return "invalid_id";
        throw e;
      }
    };

    const results = [];
    for (const i of items as { store: string; id: string; app_user_id?: string }[]) {
      let result: string;
      try {
        result = await (i.store === "app_store" ? importApple : importGoogle)(i.id, i.app_user_id);
      } catch (e) {
        result = `error: ${(e as Error).message}`; // transient: safe to retry the item
      }
      results.push({ store: i.store, id: i.id, result });
    }
    background(c, deliverWebhooks(a.app_id));
    return c.json({ results });
  });

  /** Moves a purchase to another customer, or unlinks it (app_user_id null). Fixes a wrong link, which nothing else can. */
  app.put("/v1/subscriptions/:store/:id/owner", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const store = c.req.param("store") as Store, pid = c.req.param("id");
    const b = await jsonBody(c);
    if (!STORES.includes(store) || !b || !("app_user_id" in b) || (b.app_user_id !== null && !(typeof b.app_user_id === "string" && b.app_user_id.length >= 1 && b.app_user_id.length <= 200)))
      return c.json({ error: "store: app_store | google_play; body: { app_user_id: string | null }" }, 400);
    const row = await db.prepare("SELECT app_user_id FROM subscriptions WHERE app_id = ? AND store = ? AND original_tx_id = ?").bind(a.app_id, store, pid).first<{ app_user_id: string | null }>();
    if (!row) return c.json({ error: "purchase not found" }, 404);
    if (row.app_user_id !== b.app_user_id)
      await db.batch([db.prepare("UPDATE subscriptions SET app_user_id = ? WHERE app_id = ? AND store = ? AND original_tx_id = ?").bind(b.app_user_id, a.app_id, store, pid),
        transferEvent(a.app_id, store, pid, row.app_user_id, b.app_user_id, "admin")]);
    background(c, deliverWebhooks(a.app_id));
    return c.json({ store, id: pid, app_user_id: b.app_user_id });
  });

  /**
   * Customer attributes. The SDK writes (public key) and cannot read them back: reads need the secret key, because a
   * public key ships inside the app. Value null or "" deletes. Device ids and attribution keep the first value written.
   */
  app.put("/v1/customers/:id/attributes", async (c) => {
    const a = await keyAuth(c, ["pk", "sk"]);
    if (a instanceof Response) return a;
    const userId = c.req.param("id");
    const attrs = (await jsonBody(c))?.attributes;
    if (!(a.kind === "sk" ? userId.length >= 1 && userId.length <= 200 : validUserId(userId))) return c.json({ error: "invalid app_user_id" }, 400);
    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs) || Object.keys(attrs).length < 1 || Object.keys(attrs).length > 100)
      return c.json({ error: "attributes: an object of 1-100 string keys" }, 400);
    for (const [k, v] of Object.entries(attrs)) {
      if (!(RESERVED_ATTRS.has(k) || CUSTOM_ATTR_KEY.test(k))) return c.json({ error: `invalid key: ${k}` }, 400);
      if (v !== null && !(typeof v === "string" && v.length <= 500)) return c.json({ error: `${k}: a string of up to 500 characters, or null to delete` }, 400);
    }
    const have = (await db.prepare("SELECT key FROM subscriber_attributes WHERE app_id = ? AND app_user_id = ?").bind(a.app_id, userId).all<{ key: string }>()).results.map((r) => r.key);
    const customAfter = new Set(have.filter((k) => !k.startsWith("$")));
    const steps = [];
    for (const [k, v] of Object.entries(attrs as Record<string, string | null>)) {
      if (IMMUTABLE_ATTRS.has(k) && have.includes(k)) continue;
      if (v === null || v === "") { steps.push(db.prepare("DELETE FROM subscriber_attributes WHERE app_id = ? AND app_user_id = ? AND key = ?").bind(a.app_id, userId, k)); customAfter.delete(k); continue; }
      if (!k.startsWith("$")) customAfter.add(k);
      steps.push(db.prepare("INSERT INTO subscriber_attributes (app_id, app_user_id, key, value, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (app_id, app_user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(a.app_id, userId, k, v, now()));
    }
    if (customAfter.size > MAX_CUSTOM_ATTRS) return c.json({ error: `at most ${MAX_CUSTOM_ATTRS} custom attributes per customer` }, 400);
    if (steps.length) await db.batch(steps);
    return c.json({ ok: true });
  });

  app.get("/v1/customers/:id/attributes", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const { results } = await db.prepare("SELECT key, value, updated_at FROM subscriber_attributes WHERE app_id = ? AND app_user_id = ? ORDER BY key").bind(a.app_id, c.req.param("id")).all<{ key: string; value: string; updated_at: number }>();
    return c.json({ app_user_id: c.req.param("id"), attributes: Object.fromEntries(results.map((r) => [r.key, r.value])) });
  });

  /**
   * The SDK's logIn. Returns the customer's account token (the SDK sets it as appAccountToken / obfuscatedAccountId on
   * every purchase, so a store notification can never arrive with an id the server doesn't know) and, when
   * anonymous_id is given, moves that anonymous customer's purchases and tokens to app_user_id. Knowing the random
   * anonymous id is the proof of owning it; only anonymous ids ever move this way.
   */
  app.post("/v1/identify", async (c) => {
    const a = await keyAuth(c, ["pk", "sk"]);
    if (a instanceof Response) return a;
    const b = await jsonBody(c);
    if (!b || !validUserId(b.app_user_id)) return c.json({ error: "invalid app_user_id" }, 400);
    if (b.anonymous_id !== undefined && (typeof b.anonymous_id !== "string" || !ANON.test(b.anonymous_id)))
      return c.json({ error: "anonymous_id: $anon_<uuid>" }, 400);
    const userId: string = b.app_user_id, anon: string | undefined = b.anonymous_id;
    const known = async (id: string) => (await db.prepare(
      "SELECT (SELECT COUNT(*) FROM account_tokens WHERE app_id = ? AND app_user_id = ?) + (SELECT COUNT(*) FROM subscriptions WHERE app_id = ? AND app_user_id = ?) AS n")
      .bind(a.app_id, id, a.app_id, id).first<{ n: number }>())!.n > 0;
    const created = !(await known(userId));
    const steps = [db.prepare("INSERT OR IGNORE INTO account_tokens (app_id, token, app_user_id, created_at) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM account_tokens WHERE app_id = ? AND app_user_id = ?)")
      .bind(a.app_id, crypto.randomUUID(), userId, now(), a.app_id, userId)];
    if (anon && anon !== userId) {
      steps.push(db.prepare("UPDATE subscriptions SET app_user_id = ? WHERE app_id = ? AND app_user_id = ?").bind(userId, a.app_id, anon));
      steps.push(db.prepare("UPDATE account_tokens SET app_user_id = ? WHERE app_id = ? AND app_user_id = ?").bind(userId, a.app_id, anon));
      steps.push(db.prepare("UPDATE OR IGNORE subscriber_attributes SET app_user_id = ? WHERE app_id = ? AND app_user_id = ?").bind(userId, a.app_id, anon)); // the account's own values win
      steps.push(db.prepare("DELETE FROM subscriber_attributes WHERE app_id = ? AND app_user_id = ?").bind(a.app_id, anon)); // what the account already had stays; no orphans
    }
    await db.batch(steps);
    const t = await db.prepare("SELECT token FROM account_tokens WHERE app_id = ? AND app_user_id = ? ORDER BY created_at, token LIMIT 1").bind(a.app_id, userId).first<{ token: string }>();
    background(c, deliverWebhooks(a.app_id));
    return c.json({ created, account_token: t!.token, ...(await customerView(a.app_id, userId)) });
  });

  /**
   * The SDK reports a purchase and who made it. This is the only route where a public key (pk_) writes, and what it can
   * write is proven by the store, not by the caller:
   *  - Apple: the StoreKit 2 signed transaction (JWS) is verified against Apple's chain like a notification; the id,
   *    product and bundle come from the verified payload, never from the body.
   *  - Google: the purchase token is asked to Google, which is the one that decides.
   * First link wins: a purchase already tied to another customer answers 409 and is never moved, so handing a receipt
   * to someone else (or calling with the public key) cannot take an entitlement away. Calls for a purchase already
   * linked to this customer and checked in the last 10 minutes cost nothing outbound.
   * ponytail: no per-key rate limit; random Google tokens each cost one request to Google. Add one when abused.
   */
  app.post("/v1/purchases", async (c) => {
    const a = await keyAuth(c, ["pk", "sk"]);
    if (a instanceof Response) return a;
    const b = await jsonBody(c);
    if (!b) return c.json({ error: "JSON body required" }, 400);
    const userId = b.app_user_id;
    if (!validUserId(userId)) return c.json({ error: "invalid app_user_id: 1-100 characters, no '/', not a reserved word ('null', 'guest'...), '$' only for anonymous ids" }, 400);
    const appRow = await db.prepare("SELECT apple_bundle_id, google_package_name FROM apps WHERE id = ?").bind(a.app_id).first<{ apple_bundle_id: string | null; google_package_name: string | null }>();
    const rowOf = (store: Store, id: string) => db.prepare("SELECT * FROM subscriptions WHERE app_id = ? AND store = ? AND original_tx_id = ?").bind(a.app_id, store, id).first<Snap & { checked_at: number | null }>();
    const linkStep = (store: Store, id: string) => // own statement: the upsert skips older data, and the link must not depend on that order
      db.prepare("UPDATE subscriptions SET app_user_id = ? WHERE app_id = ? AND store = ? AND original_tx_id = ? AND app_user_id IS NULL").bind(userId, a.app_id, store, id);
    const fresh = (r: (Snap & { checked_at: number | null }) | null) => !!r && r.app_user_id === userId && Math.max(r.checked_at ?? 0, r.signed_date) > now() - 10 * 60_000;
    const conflict = () => c.json({ error: "already_linked", detail: "this purchase belongs to another customer (if the purchase carries an account id, pass that same app_user_id)" }, 409);
    const automatic = b.background === true; // reported without the user asking (automatic sync): never takes a purchase from a real customer
    const policy = (await db.prepare("SELECT transfer_policy FROM apps WHERE id = ?").bind(a.app_id).first<{ transfer_policy: string }>())!.transfer_policy;
    /** Statements that hand this one purchase to the caller, or null when the owner may not lose it. Holding one purchase proves that
     *  purchase only: the owner's other purchases and tokens stay put (a whole anonymous customer moves only in /v1/identify). An anonymous owner always gives it up. */
    const handOver = (st: Store, pid: string, owner: string | null | undefined): Stmt[] | null => {
      if (!owner || owner === userId) return [];
      if ((policy === "keep" || automatic) && !ANON.test(owner)) return null;
      return [db.prepare("UPDATE subscriptions SET app_user_id = ? WHERE app_id = ? AND store = ? AND original_tx_id = ?").bind(userId, a.app_id, st, pid),
        transferEvent(a.app_id, st, pid, owner, userId, "sdk")];
    };
    let moves: Stmt[] = [];
    let store: Store, id: string, result = "linked";

    if (b.store === "app_store") {
      store = "app_store";
      if (typeof b.signed_transaction !== "string" || b.signed_transaction.length < 20 || b.signed_transaction.length > 20_000)
        return c.json({ error: "signed_transaction: the StoreKit 2 JWS (verificationResult.jwsRepresentation)" }, 400);
      let tx;
      try {
        tx = verifyAppleJws(b.signed_transaction, apple);
      } catch {
        return c.json({ error: "invalid signed_transaction" }, 400); // also what Xcode's local StoreKit testing produces
      }
      if (!appRow?.apple_bundle_id || tx.bundleId !== appRow.apple_bundle_id) return c.json({ error: "bundle_mismatch" }, 400);
      id = tx.originalTransactionId;
      const before = await rowOf(store, id);
      const mv = handOver(store, id, before?.app_user_id);
      if (!mv) return conflict();
      moves = mv;
      if (!fresh(before)) {
        const steps: Stmt[] = [];
        const toRow = (t: typeof tx) => appleToSubscription({ notificationType: "SDK", signedDate: t.signedDate ?? now(),
          data: { transactionInfo: t, environment: t.environment, bundleId: t.bundleId } });
        const appleCred = await db.prepare("SELECT iv, ciphertext, key_version FROM store_credentials WHERE app_id = ? AND store = 'app_store'").bind(a.app_id).first<{ iv: string; ciphertext: string; key_version: number }>();
        const v = await vault;
        if (v && appleCred) {
          // With credentials Apple decides, not the device: a saved JWS may predate a refund. A failure is retryable (503), never a fallback.
          try {
            const api = appleApiClient(JSON.parse(await v.decrypt(appleCred, `${a.app_id}|app_store`)) as AppleApiCredentials, appRow.apple_bundle_id, f, now);
            const env = tx.environment === "Sandbox" ? "Sandbox" : "Production";
            const res = await api.statuses(env, id);
            if (res?.data?.some((g) => g.lastTransactions?.length)) {
              if (res.bundleId !== appRow.apple_bundle_id) return c.json({ error: "bundle_mismatch" }, 400);
              const applied = await appleStatusSteps(a.app_id, res, "sdk", userId);
              if (applied === "invalid") return c.json({ error: "invalid store response" }, 502);
              steps.push(...applied.flatMap((x) => x.steps));
            } else { // statuses only covers auto-renewables: lifetime / non-renewing come from the transaction itself
              const t = await api.transaction(env, id);
              if (!t?.signedTransactionInfo) return c.json({ error: "purchase not found at Apple" }, 404);
              const fresh = verifyAppleJws(t.signedTransactionInfo, apple);
              if (fresh.bundleId !== appRow.apple_bundle_id) return c.json({ error: "bundle_mismatch" }, 400);
              const sub = toRow(fresh);
              if (!sub) return c.json({ result: "not_tracked", ...(await customerView(a.app_id, userId)) }); // consumables
              sub.app_user_id ??= userId;
              steps.push(...(await applySub(a.app_id, "app_store", sub, "sdk")).steps);
            }
          } catch {
            return c.json({ error: "could not reach Apple, retry" }, 503);
          }
        } else {
          // ponytail: no credentials: the device's signed transaction is all we have (may be stale; see limitaciones.md)
          const sub = toRow(tx);
          if (!sub) return c.json({ result: "not_tracked", ...(await customerView(a.app_id, userId)) });
          sub.app_user_id ??= userId;
          steps.push(...(await applySub(a.app_id, "app_store", sub, "sdk")).steps);
        }
        await db.batch([...steps, ...moves, linkStep(store, id)]);
      } else result = "already_linked";
    } else if (b.store === "google_play") {
      store = "google_play";
      const token = b.purchase_token;
      if (typeof token !== "string" || !/^[\w.\-]{20,2048}$/.test(token)) return c.json({ error: "purchase_token: the Play Billing purchase token" }, 400);
      const kind = b.kind === "product" ? "product" : "subscription";
      if (kind === "product" && (typeof b.product_id !== "string" || !b.product_id || b.product_id.length > 200))
        return c.json({ error: "product_id is required for kind: product" }, 400);
      if (!appRow?.google_package_name) return c.json({ error: "this app has no google_package_name" }, 400);
      id = token;
      const before = await rowOf(store, id);
      const mv = handOver(store, id, before?.app_user_id);
      if (!mv) return conflict();
      moves = mv;
      if (!fresh(before)) {
        let steps: Stmt[];
        try {
          steps = kind === "product"
            ? await refreshGoogleProduct(a.app_id, appRow.google_package_name, token, b.product_id, "sdk", userId)
            : (await refreshGoogle(a.app_id, appRow.google_package_name, token, "none", "sdk", userId)).steps;
        } catch (e) {
          if (e instanceof PermanentError) return c.json({ error: "purchase not found" }, 404);
          if (/: 400\b/.test((e as Error).message)) return c.json({ error: "invalid purchase_token" }, 400);
          throw e;
        }
        if (!steps.length) return c.json({ error: "purchase not found or not completed" }, 404);
        await db.batch([...steps, ...moves, linkStep(store, id)]);
      } else result = "already_linked";
    } else return c.json({ error: "store: app_store | google_play" }, 400);

    // The purchase may carry its own account id (appAccountToken / obfuscatedAccountId) that wins over ours: say so instead of pretending.
    const owner = (await rowOf(store, id))?.app_user_id;
    if (owner !== userId) { // the purchase carried an account id of its own (or someone else took it meanwhile): same policy as above
      const mv = handOver(store, id, owner);
      if (!mv) return conflict();
      await db.batch(mv);
    }
    // Once per app: the store's notification often lands first and the SDK's report then writes no event ("already_linked").
    await db.prepare("UPDATE apps SET sdk_purchase_at = ? WHERE id = ? AND sdk_purchase_at IS NULL").bind(now(), a.app_id).run();
    background(c, deliverWebhooks(a.app_id));
    return c.json({ result, ...(await customerView(a.app_id, userId)) });
  });

  /** Manual reconcile for this app (dashboard "Reconciliar ahora"). */
  app.post("/v1/reconcile", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const out = { app_store: await reconcileApple(a.app_id), google_play: await reconcileGoogle(a.app_id) };
    background(c, deliverWebhooks(a.app_id));
    return c.json(out);
  });

  // Google Play RTDN via Pub/Sub push. Pub/Sub retries any non-2xx for days: only transient failures return 500.
  app.post("/v1/google/:appId/notifications", async (c) => {
    const appId = c.req.param("appId");
    const row = await db.prepare("SELECT google_package_name, google_push_token FROM apps WHERE id = ?").bind(appId).first<{ google_package_name: string | null; google_push_token: string | null }>();
    // ponytail: shared URL token; verify the Pub/Sub OIDC JWT instead when tokens in URLs become a concern.
    if (!row?.google_push_token || (await sha256hex(c.req.query("token") ?? "")) !== (await sha256hex(row.google_push_token)))
      return c.json({ error: "invalid push token" }, 401);

    const msg = (await jsonBody(c))?.message;
    let n: Record<string, any>;
    try {
      n = JSON.parse(Buffer.from(msg.data, "base64").toString("utf8"));
      if (typeof msg.messageId !== "string" || !n || typeof n !== "object") throw new Error();
    } catch {
      return c.json({ ok: true, ignored: "malformed message" }); // permanent: don't make Pub/Sub retry
    }
    if (n.packageName !== row.google_package_name) return c.json({ ok: true, ignored: "package name does not match app" });

    const sn = n.subscriptionNotification, vn = n.voidedPurchaseNotification, on = n.oneTimeProductNotification;
    const type = sn ? `SUBSCRIPTION_${sn.notificationType}` : vn ? "VOIDED_PURCHASE" : n.testNotification ? "TEST"
      : n.oneTimeProductNotification ? "ONE_TIME_PRODUCT" : "OTHER";
    const key = [appId, msg.messageId];
    await db
      .prepare("INSERT INTO events (app_id, id, store, type, payload, received_at) VALUES (?, ?, 'google_play', ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(...key, type, JSON.stringify(n), now())
      .run();
    const ev = await db.prepare("SELECT processed FROM events WHERE app_id = ? AND id = ?").bind(...key).first<{ processed: number }>();
    if (ev?.processed) return c.json({ ok: true, duplicate: true });

    const steps: Stmt[] = [];
    try {
      if (sn?.purchaseToken) {
        steps.push(...(await refreshGoogle(appId, n.packageName, sn.purchaseToken, sn.notificationType === 12 ? "revoke" : "none", "push")).steps);
      } else if (vn?.purchaseToken && vn.productType === 1) {
        steps.push(...(await refreshGoogle(appId, n.packageName, vn.purchaseToken, "void", "push")).steps);
      } else if (vn?.purchaseToken && vn.productType === 2) {
        steps.push(...(await revokeStoredGoogle(appId, vn.purchaseToken, "push")));
      } else if (on?.purchaseToken && typeof on.sku === "string") {
        // 1 PURCHASED; 2 CANCELED: a pending purchase that never completed, or a purchase revoked.
        steps.push(...(on.notificationType === 2 ? await revokeStoredGoogle(appId, on.purchaseToken, "push")
          : await refreshGoogleProduct(appId, n.packageName, on.purchaseToken, on.sku, "push")));
      }
    } catch (e) {
      if (!(e instanceof PermanentError)) throw e; // transient: 500, event stays unprocessed, Pub/Sub redelivers
    }
    await db.batch([...steps, db.prepare("UPDATE events SET processed = 1 WHERE app_id = ? AND id = ?").bind(...key)]);
    if (steps.length) background(c, deliverWebhooks(appId));
    return c.json({ ok: true });
  });

  // ---- Outgoing webhooks. PUT sets the URL and returns a new signing secret (shown once; each PUT rotates it).
  app.put("/v1/webhook", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const v = await vault;
    if (!v) return c.json({ error: "server has no CREDENTIALS_KEY configured" }, 503);
    const url = (await jsonBody(c))?.url;
    const bad = webhookUrlError(url, webhookAllowInsecure);
    if (bad) return c.json({ error: bad }, 400);
    const secret = `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
    const sealed = await v.encrypt(secret, `${a.app_id}|webhook`);
    await db.batch([
      db.prepare(`INSERT INTO store_credentials (app_id, store, label, iv, ciphertext, key_version, updated_at) VALUES (?, 'webhook', ?, ?, ?, ?, ?)
        ON CONFLICT (app_id, store) DO UPDATE SET label = excluded.label, iv = excluded.iv, ciphertext = excluded.ciphertext,
          key_version = excluded.key_version, updated_at = excluded.updated_at`)
        .bind(a.app_id, url, sealed.iv, sealed.ciphertext, sealed.key_version, now()),
      db.prepare("UPDATE apps SET webhook_url = ? WHERE id = ?").bind(url, a.app_id),
    ]);
    return c.json({ url, secret });
  });

  app.delete("/v1/webhook", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    await db.batch([
      db.prepare("UPDATE apps SET webhook_url = NULL WHERE id = ?").bind(a.app_id),
      db.prepare("DELETE FROM store_credentials WHERE app_id = ? AND store = 'webhook'").bind(a.app_id),
      db.prepare("UPDATE webhook_events SET next_attempt_at = NULL, last_error = 'webhook removed' WHERE app_id = ? AND next_attempt_at IS NOT NULL").bind(a.app_id),
    ]);
    return c.json({ ok: true });
  });

  /** Sends a TEST event now (dashboard "Enviar prueba"). */
  app.post("/v1/webhook/test", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const t = now(), id = `test:${t}:${crypto.randomUUID()}`;
    const body = JSON.stringify({ id, type: "TEST", created_at: iso(t), app_id: a.app_id, source: "push" });
    const r = await db.prepare("INSERT INTO webhook_events (app_id, id, type, payload, created_at, next_attempt_at) SELECT ?, ?, 'TEST', ?, ?, ? WHERE EXISTS (SELECT 1 FROM apps WHERE id = ? AND webhook_url IS NOT NULL) RETURNING id")
      .bind(a.app_id, id, body, t, t, a.app_id).first();
    if (!r) return c.json({ error: "no webhook configured" }, 400);
    return c.json({ id, ...(await deliverWebhooks(a.app_id)) });
  });

  /** Delivery log: ?status=pending|delivered|failed. */
  app.get("/v1/webhook/events", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const status = c.req.query("status");
    const where = { pending: "next_attempt_at IS NOT NULL", delivered: "delivered_at IS NOT NULL", failed: "next_attempt_at IS NULL AND delivered_at IS NULL" }[status ?? ""] ?? "1";
    const { results } = await db
      .prepare(`SELECT id, type, created_at, attempts, next_attempt_at, delivered_at, last_error FROM webhook_events WHERE app_id = ? AND ${where} ORDER BY created_at DESC LIMIT 100`)
      .bind(a.app_id)
      .all<{ next_attempt_at: number | null; delivered_at: number | null }>();
    return c.json({
      events: results.map((e) => ({ ...e, status: e.delivered_at ? "delivered" : e.next_attempt_at ? "pending" : "failed" })),
    });
  });

  app.post("/v1/webhook/events/:id/redeliver", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const r = await db.prepare("UPDATE webhook_events SET next_attempt_at = ?, attempts = 0, delivered_at = NULL WHERE app_id = ? AND id = ? RETURNING id")
      .bind(now(), a.app_id, c.req.param("id")).first();
    if (!r) return c.json({ error: "event not found" }, 404);
    return c.json(await deliverWebhooks(a.app_id));
  });

  /** Failed-charge recovery over the last ?days= (default 30): episodes started, recovered, lost, still open. */
  app.get("/v1/metrics/billing", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const days = Math.min(Math.max(Number(c.req.query("days") ?? 30) || 30, 1), 365);
    const r = await db
      .prepare(`SELECT COUNT(*) AS started, COALESCE(SUM(outcome = 'recovered'), 0) AS recovered, COALESCE(SUM(outcome = 'lost'), 0) AS lost,
        COALESCE(SUM(outcome IS NULL), 0) AS open FROM billing_issues WHERE app_id = ? AND started_at >= ?`)
      .bind(a.app_id, now() - days * DAY)
      .first<{ started: number; recovered: number; lost: number; open: number }>();
    const ended = r!.recovered + r!.lost;
    // Same-length window just before, for the "vs." deltas.
    const prev = await db
      .prepare(`SELECT COUNT(*) AS started, COALESCE(SUM(outcome = 'recovered'), 0) AS recovered, COALESCE(SUM(outcome = 'lost'), 0) AS lost,
        COALESCE(SUM(outcome IS NULL), 0) AS open FROM billing_issues WHERE app_id = ? AND started_at >= ? AND started_at < ?`)
      .bind(a.app_id, now() - 2 * days * DAY, now() - days * DAY)
      .first<{ started: number; recovered: number; lost: number; open: number }>();
    const prevEnded = prev!.recovered + prev!.lost;
    // Per UTC day, same issues as the totals (started in the window): failures by start day, outcomes by the day they resolved.
    const { results: perDay } = await db
      .prepare(`SELECT d, SUM(started) AS started, SUM(recovered) AS recovered, SUM(lost) AS lost FROM (
          SELECT CAST(started_at / 86400000 AS INTEGER) AS d, 1 AS started, 0 AS recovered, 0 AS lost FROM billing_issues WHERE app_id = ? AND started_at >= ?
          UNION ALL SELECT CAST(resolved_at / 86400000 AS INTEGER), 0, outcome = 'recovered', outcome = 'lost' FROM billing_issues
            WHERE app_id = ? AND started_at >= ? AND outcome IS NOT NULL
        ) GROUP BY d ORDER BY d`)
      .bind(a.app_id, now() - days * DAY, a.app_id, now() - days * DAY)
      .all<{ d: number; started: number; recovered: number; lost: number }>();
    const daily = perDay.map(({ d, ...x }) => ({ day: iso(d * DAY)!.slice(0, 10), ...x }));
    // Per currency, never converted. Gross store price: before the store's commission and (Apple) unknown tax treatment.
    const { results } = await db
      .prepare(`SELECT store, currency, SUM(CASE WHEN outcome = 'recovered' THEN amount_milli ELSE 0 END) AS recovered,
        SUM(CASE WHEN outcome = 'lost' THEN amount_milli ELSE 0 END) AS lost
        FROM billing_issues WHERE app_id = ? AND started_at >= ? AND currency IS NOT NULL GROUP BY store, currency ORDER BY store, currency`)
      .bind(a.app_id, now() - days * DAY)
      .all<{ store: string; currency: string; recovered: number; lost: number }>();
    // By store too: Google's price excludes tax, Apple doesn't say. Never summed together.
    const amounts: Record<string, Record<string, { recovered: number; lost: number }>> = {};
    for (const x of results) (amounts[x.store] ??= {})[x.currency] = { recovered: x.recovered / 1000, lost: x.lost / 1000 };
    return c.json({ days, ...r, recovery_rate: ended ? r!.recovered / ended : null, amounts, daily,
      previous: { ...prev, recovery_rate: prevEnded ? prev!.recovered / prevEnded : null } });
  });

  // SDKs poll this: If-None-Match → 304 with no body when nothing changed.
  // ponytail: saves bandwidth, not the D1 read; cache per customer if reads ever dominate cost.
  app.use("/v1/customers/*", etag());

  // Full export, paginated by rowid. Secrets (api_keys, store_credentials) are never exported.
  const EXPORTABLE: Record<string, string> = {
    products: "store, product_id, entitlement",
    subscriptions: "store, original_tx_id, app_user_id, product_id, status, expires_at, grace_expires_at, auto_renew, revoked_at, environment, signed_date, price_milli, currency, started_at, period, offer",
    subscription_events: "id, store, original_tx_id, type, at, source",
    events: "id, store, type, payload, received_at, processed, source",
    billing_issues: "store, original_tx_id, started_at, resolved_at, outcome, amount_milli, currency",
    account_tokens: "token, app_user_id, created_at",
    subscriber_attributes: "app_user_id, key, value, updated_at",
  };
  app.get("/v1/export/:table", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const table = c.req.param("table");
    const cols = EXPORTABLE[table];
    if (!cols) return c.json({ error: `table must be one of ${Object.keys(EXPORTABLE).join(", ")}` }, 400);
    const after = Number(c.req.query("cursor") ?? 0);
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 500), 1), 1000);
    if (!Number.isInteger(after) || !Number.isInteger(limit)) return c.json({ error: "cursor and limit must be integers" }, 400);
    const { results } = await db
      .prepare(`SELECT rowid AS _rowid, ${cols} FROM ${table} WHERE app_id = ? AND rowid > ? ORDER BY rowid LIMIT ?`)
      .bind(a.app_id, after, limit)
      .all<Record<string, unknown> & { _rowid: number }>();
    const rows = results.map(({ _rowid, ...r }) => (table === "events" ? { ...r, payload: JSON.parse(String(r.payload)) } : r));
    return c.json({ table, rows, next_cursor: results.length === limit ? results[results.length - 1]._rowid : null });
  });

  /** What the app asks for: access per entitlement plus every purchase, computed now. */
  const customerView = async (appId: string, userId: string) => {
    const { results } = await db
      .prepare(
        `SELECT s.*, p.entitlement, a.google_package_name, a.renewal_margin_hours FROM subscriptions s
         JOIN apps a ON a.id = s.app_id
         LEFT JOIN products p ON p.app_id = s.app_id AND p.store = s.store AND p.product_id = s.product_id
         WHERE s.app_id = ? AND s.app_user_id = ?`,
      )
      .bind(appId, userId)
      .all<ViewRow & { entitlement: string | null }>();

    const t = now();
    const subscriptions: Record<string, object> = {};
    const entitlements: Record<string, { active: boolean; expires_at: string | null; product_id: string; store: string; renewal_margin: boolean }> = {};
    for (const s of results) {
      const v = subscriptionView(s, t);
      const { active, until, inMargin } = v;
      subscriptions[s.original_tx_id] = v.json;
      if (!s.entitlement) continue;
      const prev = entitlements[s.entitlement];
      const prevUntil = prev ? (prev.expires_at === null ? Infinity : Date.parse(prev.expires_at)) : -1;
      // Keep the purchase that grants access the longest (e.g. after an upgrade between products).
      if (!prev || (active && !prev.active) || (active === prev.active && until > prevUntil)) {
        // renewal_margin: active only thanks to the opt-in margin, nothing paid for this time yet.
        entitlements[s.entitlement] = { active, expires_at: until === Infinity ? null : iso(until), product_id: s.product_id, store: s.store, renewal_margin: inMargin };
      }
    }
    return { app_user_id: userId, entitlements, subscriptions };
  };

  app.get("/v1/customers/:id", async (c) => {
    const auth = await keyAuth(c, ["pk", "sk"]);
    if (auth instanceof Response) return auth;
    return c.json(await customerView(auth.app_id, c.req.param("id")));
  });

  // ---- Panel reads (sk_). Same status logic as the customer API (subscriptionView), so list and detail agree.
  const pageArgs = (c: Context) => {
    const before = Number(c.req.query("cursor") ?? Number.MAX_SAFE_INTEGER);
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50), 1), 200);
    return Number.isInteger(before) && Number.isInteger(limit) ? { before, limit } : null;
  };

  /** Newest first. ?app_user_id= exact match. */
  app.get("/v1/subscriptions", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const pg = pageArgs(c);
    if (!pg) return c.json({ error: "cursor and limit must be integers" }, 400);
    const user = c.req.query("app_user_id") ?? null;
    const { results } = await db
      .prepare(`SELECT s.rowid AS _rowid, s.*, a.google_package_name, a.renewal_margin_hours FROM subscriptions s JOIN apps a ON a.id = s.app_id
        WHERE s.app_id = ? AND (? IS NULL OR s.app_user_id = ?) AND s.rowid < ? ORDER BY s.rowid DESC LIMIT ?`)
      .bind(a.app_id, user, user, pg.before, pg.limit)
      .all<ViewRow & { _rowid: number }>();
    const t = now();
    return c.json({
      subscriptions: results.map((s) => ({ id: s.original_tx_id, app_user_id: s.app_user_id, ...subscriptionView(s, t).json })),
      next_cursor: results.length === pg.limit ? results[results.length - 1]._rowid : null,
    });
  });

  /** Store notifications, newest first, without payload (GET /v1/events/:id has it). ?days= only the last N days. */
  app.get("/v1/events", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const pg = pageArgs(c);
    const days = c.req.query("days") === undefined ? null : Number(c.req.query("days"));
    if (!pg || (days !== null && (!Number.isInteger(days) || days < 1))) return c.json({ error: "cursor, limit and days must be integers" }, 400);
    const { results } = await db
      .prepare("SELECT rowid AS _rowid, id, store, type, received_at, processed, source FROM events WHERE app_id = ? AND rowid < ? AND received_at >= ? ORDER BY rowid DESC LIMIT ?")
      .bind(a.app_id, pg.before, days === null ? 0 : now() - days * DAY, pg.limit)
      .all<{ _rowid: number; received_at: number }>();
    return c.json({
      events: results.map(({ _rowid, ...e }) => ({ ...e, received_at: iso(e.received_at) })),
      next_cursor: results.length === pg.limit ? results[results.length - 1]._rowid : null,
    });
  });

  app.get("/v1/events/:id", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const e = await db.prepare("SELECT id, store, type, payload, received_at, processed, source FROM events WHERE app_id = ? AND id = ?")
      .bind(a.app_id, c.req.param("id")).first<{ payload: string; received_at: number }>();
    if (!e) return c.json({ error: "event not found" }, 404);
    return c.json({ ...e, received_at: iso(e.received_at), payload: JSON.parse(e.payload) });
  });

  /**
   * Current counts for the overview, from subscriptionView over every row of the app.
   * ponytail: reads all subscriptions of the app per call; keep counters or snapshot daily when apps get big.
   * No MRR: renewal price is stored, billing period isn't.
   */
  app.get("/v1/metrics/overview", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const m = computeMetrics(await viewRows(a.app_id), now());
    const failed = await db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE app_id = ? AND next_attempt_at IS NULL AND delivered_at IS NULL")
      .bind(a.app_id).first<{ n: number }>();
    return c.json({ ...m, webhooks_failed: failed!.n });
  });

  /**
   * Every purchase in one compact list, for charts that filter each other in the browser. Status and access come from
   * subscriptionView (never recomputed in the browser); `now` is the server's clock for countdowns.
   * ponytail: capped at 5000 rows, latest access end first (lifetime, then active), so only old expired rows fall off
   * (truncated: true); big apps need server-side aggregation (Workers CPU limits).
   */
  app.get("/v1/metrics/subscriptions", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const CAP = 5000;
    const { results } = await db
      .prepare(`SELECT s.*, a.google_package_name, a.renewal_margin_hours FROM subscriptions s JOIN apps a ON a.id = s.app_id
        WHERE s.app_id = ? ORDER BY s.expires_at IS NULL DESC, MAX(s.expires_at, COALESCE(s.grace_expires_at, 0)) DESC LIMIT ?`)
      .bind(a.app_id, CAP + 1).all<ViewRow>();
    const t = now();
    const rows = results.slice(0, CAP).map((s) => {
      const v = subscriptionView(s, t);
      return {
        id: s.original_tx_id, user: s.app_user_id, store: s.store, product: s.product_id, status: v.json.status, active: v.active,
        until: v.until === Infinity ? null : v.until, ended: s.revoked_at ?? s.replaced_at, started: s.started_at ?? null,
        auto_renew: s.auto_renew, price: s.price_milli, currency: s.currency, period: s.period ?? null, offer: s.offer ?? null, env: s.environment,
      };
    });
    return c.json({ now: t, truncated: results.length > CAP, rows });
  });

  /** Lifecycle steps per UTC day and type. `since`: history starts when the app was created (no backfill). */
  app.get("/v1/metrics/activity", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const days = Number(c.req.query("days") ?? 90);
    if (!Number.isInteger(days) || days < 1 || days > 730) return c.json({ error: "days must be 1-730" }, 400);
    const env = c.req.query("environment") ?? "Production";
    const t = now();
    const { results } = await db
      .prepare(`SELECT CAST(e.at / 86400000 AS INTEGER) AS d, e.type, e.store, s.product_id AS product, COUNT(*) AS n FROM subscription_events e
        JOIN subscriptions s ON s.app_id = e.app_id AND s.store = e.store AND s.original_tx_id = e.original_tx_id
        WHERE e.app_id = ? AND e.at >= ? AND s.environment = ? GROUP BY d, e.type, e.store, s.product_id ORDER BY d`)
      .bind(a.app_id, t - days * DAY, env).all<{ d: number; type: string; store: string; product: string; n: number }>();
    const app_ = await db.prepare("SELECT created_at FROM apps WHERE id = ?").bind(a.app_id).first<{ created_at: number }>();
    return c.json({ days, environment: env, since: iso(app_!.created_at), rows: results.map((r) => ({ day: iso(r.d * DAY)!.slice(0, 10), type: r.type, store: r.store, product: r.product, n: r.n })) });
  });

  /** Daily snapshots (first cron run of each UTC day), oldest first. Today's live point is GET /v1/metrics/overview. */
  app.get("/v1/metrics/daily", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const days = Number(c.req.query("days") ?? 90);
    if (!Number.isInteger(days) || days < 1 || days > 730) return c.json({ error: "days must be 1-730" }, 400);
    const from = new Date(now() - days * DAY).toISOString().slice(0, 10);
    const { results } = await db.prepare("SELECT day, data FROM daily_metrics WHERE app_id = ? AND day >= ? ORDER BY day")
      .bind(a.app_id, from).all<{ day: string; data: string }>();
    return c.json({ days: results.map((r) => ({ day: r.day, ...JSON.parse(r.data) })) });
  });

  /** One customer's lifecycle across their purchases, oldest first. */
  app.get("/v1/customers/:id/history", async (c) => {
    const a = await keyAuth(c, ["sk"]);
    if (a instanceof Response) return a;
    const { results } = await db
      .prepare(`SELECT e.type, e.at, e.store, e.original_tx_id AS purchase, e.source, s.product_id FROM subscription_events e
        JOIN subscriptions s ON s.app_id = e.app_id AND s.store = e.store AND s.original_tx_id = e.original_tx_id
        WHERE e.app_id = ? AND s.app_user_id = ? ORDER BY e.at LIMIT 500`)
      .bind(a.app_id, c.req.param("id")).all<{ at: number }>();
    return c.json({ history: results.map((e) => ({ ...e, at: iso(e.at) })) });
  });

  return Object.assign(app, { reconcileAll, deliverWebhooks, idle: () => Promise.all([...inflight]) });
}

type ViewRow = SubscriptionRow & { store: string; replaced_at: number | null; google_package_name: string | null; renewal_margin_hours: number };

/**
 * Counts for the overview and the daily snapshot. MRR: active, paid (not a free trial, not in a billing issue, not in
 * the unpaid renewal margin), auto-renewable, Production, with a known period, normalized to a month. Grouped by store
 * and currency, never summed across them. Rows left out only for an unknown period are counted in no_period.
 */
export function computeMetrics(rows: ViewRow[], t: number) {
  const by_status: Record<string, number> = {};
  const active_by_store: Record<string, number> = {};
  const production_by_store: Record<string, number> = {}; // charts default to Production; Sandbox would inflate them
  const mrr: Record<string, Record<string, number>> = {};
  let active = 0, billing_issue = 0, trials = 0, no_period = 0, at_risk = 0, no_user = 0, production_total = 0;
  for (const s of rows) {
    const v = subscriptionView(s, t);
    by_status[v.json.status] = (by_status[v.json.status] ?? 0) + 1;
    if (v.json.billing_issue) billing_issue++;
    if (s.environment === "Production") {
      production_total++;
      if (s.app_user_id === null) no_user++;
    }
    if (!v.active) continue;
    active++;
    active_by_store[s.store] = (active_by_store[s.store] ?? 0) + 1;
    if (s.environment !== "Production") continue; // below: Production only, like the panel's default view
    production_by_store[s.store] = (production_by_store[s.store] ?? 0) + 1;
    // About to lose access: failed charge, unpaid margin, or cancelled and ending within 7 days (same rule as the panel).
    const status = v.json.status;
    if (status === "grace" || status === "pending_renewal" || (status === "cancelled" && v.until - t < 7 * DAY)) at_risk++;
    if (s.offer === "free_trial") { trials++; continue; }
    if (v.inMargin || v.json.billing_issue || s.auto_renew === null || s.price_milli === null || !s.currency) continue;
    const months = periodMonths(s.period);
    if (months === null) { no_period++; continue; }
    const st = (mrr[s.store] ??= {});
    st[s.currency] = Math.round(((st[s.currency] ?? 0) + s.price_milli / months / 1000) * 100) / 100;
  }
  return { total: rows.length, active, active_by_store, production_by_store, billing_issue, by_status, trials, mrr, no_period, at_risk, no_user, production_total };
}

/** Access and status as of t: the single definition used by the customer API, lists and metrics. */
function subscriptionView(s: ViewRow, t: number) {
  const paidUntil = s.expires_at === null ? Infinity : Math.max(s.expires_at, s.grace_expires_at ?? 0);
  // Opt-in renewal margin: an auto-renewing, healthy subscription keeps access a few hours past expiry while the
  // renewal notice is late (store outage). Not for billing issues (the store has its own grace) or cancellations.
  const margin = s.auto_renew === 1 && s.status === "active" && s.expires_at !== null && s.renewal_margin_hours > 0
    ? s.expires_at + s.renewal_margin_hours * 3_600_000 : null;
  const inMargin = paidUntil <= t && margin !== null && margin > t && s.revoked_at === null && s.replaced_at === null;
  const until = inMargin ? margin! : paidUntil;
  const active = s.revoked_at === null && s.replaced_at === null && until > t;
  const status = s.revoked_at !== null ? "revoked"
    : s.replaced_at !== null ? "replaced" // plan change: the new purchase carries the access
    : inMargin ? "pending_renewal" // unpaid yet: shown so the app can tell
    : !active ? (s.status === "paused" ? "paused" : "expired") // also covers a missed EXPIRED notification
    : s.status === "grace" ? "grace"
    : s.auto_renew === 0 ? "cancelled" // cancelled, access until expiry
    : "active";
  // Failed charge the user can still fix: the app shows "update your payment" with this link.
  // Apple's web URL is unverified; in-app, StoreKit's showManageSubscriptions is the documented route.
  const billing_issue = (s.status === "grace" || s.status === "billing_retry") && s.revoked_at === null && s.replaced_at === null
    ? {
      access_until: iso(until === Infinity ? null : until),
      manage_url: s.store === "google_play"
        ? `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(s.product_id)}&package=${encodeURIComponent(s.google_package_name ?? "")}`
        : "https://apps.apple.com/account/subscriptions",
    }
    : null;
  return {
    active, until, inMargin,
    json: {
      product_id: s.product_id, store: s.store, status, active, expires_at: iso(s.expires_at),
      grace_expires_at: iso(s.grace_expires_at), auto_renew: s.auto_renew === null ? null : s.auto_renew === 1, environment: s.environment,
      price: price(s), billing_issue, renewal_margin_until: inMargin ? iso(margin) : null,
    },
  };
}

export function upsertSubscription(db: Db, appId: string, store: "app_store" | "google_play", s: SubscriptionRow) {
  // Apple carries revocation in the payload (REFUND_REVERSED clears it). Google refetches never mention it,
  // so a revocation from a voided-purchase notification must survive them.
  const revoked = store === "google_play" ? "COALESCE(subscriptions.revoked_at, excluded.revoked_at)" : "excluded.revoked_at";
  return db
    .prepare(
      `INSERT INTO subscriptions (app_id, store, original_tx_id, app_user_id, product_id, status, expires_at,
         grace_expires_at, auto_renew, revoked_at, environment, signed_date, price_milli, currency, started_at, period, offer)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (app_id, store, original_tx_id) DO UPDATE SET
         app_user_id = COALESCE(subscriptions.app_user_id, excluded.app_user_id), -- first link wins: a later notification or import never moves a purchase to another customer
         product_id = excluded.product_id, status = excluded.status, expires_at = excluded.expires_at,
         grace_expires_at = excluded.grace_expires_at, auto_renew = excluded.auto_renew,
         revoked_at = ${revoked}, environment = excluded.environment, signed_date = excluded.signed_date,
         price_milli = COALESCE(excluded.price_milli, subscriptions.price_milli),
         currency = CASE WHEN excluded.price_milli IS NULL THEN subscriptions.currency ELSE excluded.currency END,
         started_at = MIN(COALESCE(excluded.started_at, subscriptions.started_at), COALESCE(subscriptions.started_at, excluded.started_at)),
         period = CASE WHEN excluded.product_id = subscriptions.product_id THEN COALESCE(excluded.period, subscriptions.period) ELSE excluded.period END,
         offer = COALESCE(excluded.offer, subscriptions.offer)
       WHERE excluded.signed_date >= subscriptions.signed_date`, // out-of-order delivery never rolls state back
    )
    .bind(appId, store, s.original_tx_id, s.app_user_id, s.product_id, s.status, s.expires_at,
      s.grace_expires_at, s.auto_renew, s.revoked_at, s.environment, s.signed_date, s.price_milli, s.currency,
      s.started_at ?? null, s.period ?? null, s.offer ?? null);
}
