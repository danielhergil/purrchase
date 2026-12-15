-- Google Play + encrypted store credentials.

ALTER TABLE apps ADD COLUMN google_package_name TEXT;
-- Random per-app token in the Pub/Sub push URL (?token=). Plaintext on purpose: a forged push can only make us
-- refetch from Google, whose answer is authoritative; storing it lets the dashboard show the push URL again.
ALTER TABLE apps ADD COLUMN google_push_token TEXT;

-- Store credentials (Google service account JSON, later Apple .p8), AES-256-GCM, AAD = "app_id|store".
CREATE TABLE store_credentials (
  app_id TEXT NOT NULL REFERENCES apps(id),
  store TEXT NOT NULL,
  label TEXT NOT NULL, -- non-secret, shown in the dashboard (service account email)
  iv TEXT NOT NULL, -- base64url, fresh per encryption
  ciphertext TEXT NOT NULL, -- base64url
  key_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, store)
);
