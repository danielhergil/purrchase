# Spike: idempotent notification ingestion on D1

`schema.sql` (SQLite, shared by D1 and self-host) + `worker.mjs` (`ingest()`: store raw event with
`ON CONFLICT DO NOTHING RETURNING`, then one `batch()` transaction upserting subscription + entitlement).

## Results (2026-12-10, remote D1, Worker in MAD)
| n events | rows written / event | wall ms / event | replayed duplicates | rows / duplicate |
|---|---|---|---|---|
| 1 | 7 | 106 | 1 | 0 |
| 20 | 6.9 | 59 | 20 | 0 |
| 100 | 5.6 | 64 | 100 | 0 |

- Idempotency holds: replayed events write 0 rows.
- ~6-7 billed rows per new event (index writes count). Free plan 100k rows/day ≈ 15k events/day.
  Workers Paid: 50M rows/month included ≈ 7-8M events/month, then $1/M rows ≈ $6-7 per extra million events.
- ~60 ms wall per event = 2 sequential D1 round trips; fine behind a queue, not measured as CPU.
