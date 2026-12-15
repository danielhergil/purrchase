-- SDK identity: a server-issued token per customer (set by the SDK as appAccountToken / obfuscatedAccountId) and a per-app transfer policy.
CREATE TABLE account_tokens (
  app_id TEXT NOT NULL REFERENCES apps(id),
  token TEXT NOT NULL,
  app_user_id TEXT NOT NULL, -- no unique index: after a merge, two tokens can point to one customer
  created_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, token)
);
CREATE INDEX account_tokens_user ON account_tokens (app_id, app_user_id);
-- transfer: a purchase presented by another real customer moves to them (the previous owner loses access); keep: it never moves.
ALTER TABLE apps ADD COLUMN transfer_policy TEXT NOT NULL DEFAULT 'transfer' CHECK (transfer_policy IN ('transfer', 'keep'));
