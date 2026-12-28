CREATE TABLE IF NOT EXISTS vo_devices (
    id TEXT PRIMARY KEY NOT NULL,
    project TEXT NOT NULL,
    owner TEXT NOT NULL,
    binding BLOB NOT NULL CHECK(length(binding)=32),
    receipt TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    expires INTEGER NOT NULL,
    invitation BLOB UNIQUE,
    device BLOB UNIQUE,
    verification BLOB,
    UNIQUE(project,owner,receipt),
    CHECK ((invitation IS NULL) != (device IS NULL)),
    CHECK ((device IS NULL) = (name='')),
    CHECK (verification IS NULL OR device IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS vo_devices_expiry ON vo_devices(expires);
