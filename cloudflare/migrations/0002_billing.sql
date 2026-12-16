ALTER TABLE devices ADD COLUMN trial_started_at INTEGER;
ALTER TABLE devices ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE devices ADD COLUMN stripe_subscription_id TEXT;
ALTER TABLE devices ADD COLUMN subscription_status TEXT;
ALTER TABLE devices ADD COLUMN subscription_period_end INTEGER;
CREATE INDEX IF NOT EXISTS devices_stripe_customer ON devices(stripe_customer_id);
CREATE INDEX IF NOT EXISTS devices_stripe_subscription ON devices(stripe_subscription_id);
