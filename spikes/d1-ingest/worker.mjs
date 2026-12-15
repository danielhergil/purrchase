// Spike: idempotent ingestion of a store notification into D1.
// POST /?n=K ingests K new notifications, then replays them all (duplicates must write nothing).
export async function ingest(db, ev) {
  const now = Date.now();
  // 1) Store raw event; duplicate id -> no row returned -> stop.
  const ins = await db
    .prepare("INSERT INTO events (id, tenant, type, payload, received_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(id) DO NOTHING RETURNING id")
    .bind(ev.id, ev.tenant, ev.type, JSON.stringify(ev), now)
    .all();
  let rows = ins.meta.rows_written;
  if (ins.results.length === 0) return { dup: true, rows };
  // 2) Project state atomically (batch = one transaction).
  // ponytail: crash between 1 and 2 leaves processed=0; reconciliation job re-runs those.
  const res = await db.batch([
    db.prepare(`INSERT INTO subscriptions (tenant, original_tx_id, app_user_id, product, status, expires_at, updated_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                ON CONFLICT(tenant, original_tx_id) DO UPDATE SET status=excluded.status, expires_at=excluded.expires_at, updated_at=excluded.updated_at`)
      .bind(ev.tenant, ev.originalTxId, ev.appUserId, ev.product, ev.status, ev.expiresAt, now),
    db.prepare(`INSERT INTO entitlements (tenant, app_user_id, entitlement, expires_at) VALUES (?1, ?2, 'pro', ?3)
                ON CONFLICT(tenant, app_user_id, entitlement) DO UPDATE SET expires_at=excluded.expires_at`)
      .bind(ev.tenant, ev.appUserId, ev.expiresAt),
    db.prepare("UPDATE events SET processed = 1 WHERE id = ?1").bind(ev.id),
  ]);
  for (const r of res) rows += r.meta.rows_written;
  return { dup: false, rows };
}

export default {
  async fetch(req, env) {
    const n = Math.min(Number(new URL(req.url).searchParams.get("n") ?? 1), 200);
    const run = crypto.randomUUID();
    const evs = Array.from({ length: n }, (_, i) => ({
      id: `${run}-${i}`, tenant: "t1", type: "DID_RENEW", originalTxId: `tx-${i % 50}`,
      appUserId: `u-${i % 50}`, product: "pro_monthly", status: "active", expiresAt: Date.now() + 2.6e9,
    }));
    const t0 = Date.now();
    let fresh = 0, rowsFresh = 0;
    for (const ev of evs) { const r = await ingest(env.DB, ev); fresh += !r.dup; rowsFresh += r.rows; }
    const t1 = Date.now();
    let dups = 0, rowsDup = 0;
    for (const ev of evs) { const r = await ingest(env.DB, ev); dups += r.dup; rowsDup += r.rows; }
    return Response.json({ n, fresh, rowsPerEvent: rowsFresh / n, msPerEvent: (t1 - t0) / n, dups, rowsPerDup: rowsDup / n });
  },
};
