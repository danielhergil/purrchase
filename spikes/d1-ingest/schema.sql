-- Same SQLite schema for D1 (cloud) and local SQLite (self-host).
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,            -- Apple notificationUUID / Google messageId / Stripe event id
  tenant TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subscriptions (
  tenant TEXT NOT NULL,
  original_tx_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant, original_tx_id)
);
CREATE TABLE IF NOT EXISTS entitlements (
  tenant TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  entitlement TEXT NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (tenant, app_user_id, entitlement)
);
