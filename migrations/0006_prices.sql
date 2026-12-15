-- Prices in milliunits (x1000) of `currency`, as the stores report them. NULL when the store didn't say.
ALTER TABLE subscriptions ADD COLUMN price_milli INTEGER;
ALTER TABLE subscriptions ADD COLUMN currency TEXT;
-- Amount at stake in a failed-charge episode: charged on recovery, the last known price when lost.
ALTER TABLE billing_issues ADD COLUMN amount_milli INTEGER;
ALTER TABLE billing_issues ADD COLUMN currency TEXT;
