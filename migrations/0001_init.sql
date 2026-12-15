-- Same file for Cloudflare D1 and self-hosted SQLite. Times are epoch milliseconds.

CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  apple_bundle_id TEXT,
  created_at INTEGER NOT NULL
);

-- pk_ = public key shipped in the app (read one customer); sk_ = secret key for servers.
CREATE TABLE api_keys (
  hash TEXT PRIMARY KEY, -- sha256 hex of the full key; the key itself is never stored
  app_id TEXT NOT NULL REFERENCES apps(id),
  kind TEXT NOT NULL CHECK (kind IN ('pk', 'sk')),
  created_at INTEGER NOT NULL
);

-- Which store product unlocks which entitlement ("pro").
CREATE TABLE products (
  app_id TEXT NOT NULL REFERENCES apps(id),
  store TEXT NOT NULL,
  product_id TEXT NOT NULL,
  entitlement TEXT NOT NULL,
  PRIMARY KEY (app_id, store, product_id, entitlement)
);

-- Raw store notifications, exactly once per (app, store id).
CREATE TABLE events (
  app_id TEXT NOT NULL,
  id TEXT NOT NULL, -- Apple notificationUUID
  store TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL, -- verified, decoded JSON
  received_at INTEGER NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, id)
);

-- Latest known state per purchase. Access is computed at read time from this table,
-- so a missed EXPIRED notification can never leave access on forever.
CREATE TABLE subscriptions (
  app_id TEXT NOT NULL,
  store TEXT NOT NULL,
  original_tx_id TEXT NOT NULL,
  app_user_id TEXT,
  product_id TEXT NOT NULL,
  status TEXT NOT NULL, -- active | grace | billing_retry | expired | revoked
  expires_at INTEGER, -- NULL = lifetime purchase
  grace_expires_at INTEGER,
  auto_renew INTEGER,
  revoked_at INTEGER,
  environment TEXT NOT NULL,
  signed_date INTEGER NOT NULL, -- of the newest notification applied; older ones are ignored
  PRIMARY KEY (app_id, store, original_tx_id)
);
CREATE INDEX subscriptions_by_user ON subscriptions (app_id, app_user_id);
