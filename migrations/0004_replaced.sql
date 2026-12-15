-- Google plan changes: the old purchase token stops granting access once the new one has started.
-- Separate column so refetches of the old token (whose reported state Google does not document) never undo it.
ALTER TABLE subscriptions ADD COLUMN replaced_at INTEGER;
