-- Reconciliation: replay store history to recover notifications that never arrived.

-- push = arrived by webhook; reconcile = recovered from the store's history API.
ALTER TABLE events ADD COLUMN source TEXT NOT NULL DEFAULT 'push';

CREATE TABLE reconcile_state (
  app_id TEXT NOT NULL REFERENCES apps(id),
  store TEXT NOT NULL,
  cursor INTEGER, -- start of the last fully successful run; next run re-scans from here minus an overlap
  last_run_at INTEGER,
  last_error TEXT, -- shown in the dashboard (e.g. 401 from bad credentials)
  recovered_total INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, store)
);
