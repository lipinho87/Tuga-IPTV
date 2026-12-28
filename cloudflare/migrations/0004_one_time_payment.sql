-- One payment unlocks a device for good. A refund clears paid_at and keeps the payment's ID.
ALTER TABLE portal_devices ADD COLUMN stripe_payment_id TEXT;
ALTER TABLE portal_devices ADD COLUMN paid_at INTEGER;
CREATE INDEX portal_devices_stripe_payment ON portal_devices(stripe_payment_id);
