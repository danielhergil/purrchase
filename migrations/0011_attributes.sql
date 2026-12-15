-- Customer attributes written by the SDK (public key, write-only there) and read with the secret key.
CREATE TABLE subscriber_attributes (
  app_id TEXT NOT NULL REFERENCES apps(id),
  app_user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, app_user_id, key)
);
