-- Keep the existing MAC/key portal and its playlist foreign keys intact.
ALTER TABLE devices RENAME TO portal_devices;

CREATE TABLE licenses (
  id TEXT PRIMARY KEY,
  activation_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  trial_started_at INTEGER NOT NULL
);

CREATE INDEX devices_license ON devices(license_id);
CREATE UNIQUE INDEX devices_one_device_per_license ON devices(license_id) WHERE license_id IS NOT NULL;
CREATE INDEX devices_last_seen ON devices(last_seen);
CREATE INDEX licenses_status_expiry ON licenses(status, expires_at);

CREATE TABLE device_rate_limits (
  key TEXT PRIMARY KEY,
  window_started INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE INDEX device_rate_expiry ON device_rate_limits(window_started);
