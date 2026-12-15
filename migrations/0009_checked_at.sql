-- Last time reconciliation asked the store for this row's status (Apple rotation). Bookkeeping only: never orders data.
ALTER TABLE subscriptions ADD COLUMN checked_at INTEGER;
