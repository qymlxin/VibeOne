CREATE TABLE IF NOT EXISTS chat_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project text NOT NULL REFERENCES chat_projects,
    owner text NOT NULL,
    binding bytea NOT NULL CHECK(length(binding)=32),
    receipt uuid NOT NULL,
    name text NOT NULL DEFAULT '',
    expires bigint NOT NULL,
    invitation bytea UNIQUE,
    device bytea UNIQUE,
    verification bytea,
    UNIQUE(project,owner,receipt),
    CHECK ((invitation IS NULL) <> (device IS NULL)),
    CHECK ((device IS NULL) = (name='')),
    CHECK (verification IS NULL OR device IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS chat_devices_expiry ON chat_devices(expires);
