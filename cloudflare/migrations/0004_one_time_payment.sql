-- Set by the administrator when a device is paid for. It has no end date.
ALTER TABLE portal_devices ADD COLUMN paid_at INTEGER;
