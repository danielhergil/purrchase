-- Opt-in: hours an auto-renewing subscription keeps access past its expiry while the renewal notice is late
-- (store outage, lost notification). 0 = off. Access nobody has paid for yet, so the tenant chooses it.
ALTER TABLE apps ADD COLUMN renewal_margin_hours INTEGER NOT NULL DEFAULT 0;
