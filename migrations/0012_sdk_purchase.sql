-- When the SDK first reported a purchase (POST /v1/purchases), whatever the store notification did first. Drives the sdk.first_purchase check.
ALTER TABLE apps ADD COLUMN sdk_purchase_at INTEGER;
