-- History for the panel's charts. Recorded for every app, with or without a webhook.
ALTER TABLE subscriptions ADD COLUMN started_at INTEGER; -- first purchase of the series (Apple originalPurchaseDate, Google startTime)
ALTER TABLE subscriptions ADD COLUMN period TEXT; -- billing period: P1W, P1M, P2M, P3M, P6M, P1Y; NULL = unknown (left out of MRR)
ALTER TABLE subscriptions ADD COLUMN offer TEXT; -- current phase: base, free_trial, discount; NULL = unknown

-- One row per lifecycle step (same types and ids as the webhook events). `at` is when it happened, not when we heard.
CREATE TABLE subscription_events (
  app_id TEXT NOT NULL REFERENCES apps(id),
  id TEXT NOT NULL,
  store TEXT NOT NULL,
  original_tx_id TEXT NOT NULL,
  type TEXT NOT NULL,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (app_id, id)
);
CREATE INDEX subscription_events_at ON subscription_events (app_id, at);
CREATE INDEX subscription_events_purchase ON subscription_events (app_id, store, original_tx_id);

-- One snapshot per app per UTC day (first cron run of the day). data: JSON from computeMetrics.
CREATE TABLE daily_metrics (
  app_id TEXT NOT NULL REFERENCES apps(id),
  day TEXT NOT NULL, -- YYYY-MM-DD, UTC
  data TEXT NOT NULL,
  PRIMARY KEY (app_id, day)
);
