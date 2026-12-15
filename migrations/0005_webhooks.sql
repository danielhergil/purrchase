-- Outgoing webhooks (transactional outbox) and billing-issue history (payment recovery metrics).
ALTER TABLE apps ADD COLUMN webhook_url TEXT; -- signing secret lives in store_credentials (store = 'webhook')

CREATE TABLE webhook_events (
  app_id TEXT NOT NULL REFERENCES apps(id),
  id TEXT NOT NULL, -- deterministic: store:purchase:TYPE:time, so a replay never duplicates
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER, -- NULL: delivered (delivered_at set) or gave up (failed)
  delivered_at INTEGER,
  last_error TEXT,
  PRIMARY KEY (app_id, id)
);
CREATE INDEX webhook_events_due ON webhook_events (next_attempt_at) WHERE next_attempt_at IS NOT NULL;

-- One row per failed-charge episode; outcome recovered | lost once it ends.
CREATE TABLE billing_issues (
  app_id TEXT NOT NULL REFERENCES apps(id),
  store TEXT NOT NULL,
  original_tx_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  resolved_at INTEGER,
  outcome TEXT,
  PRIMARY KEY (app_id, store, original_tx_id, started_at)
);
