// Package integration accepts external tickets and delivers redacted project events.
package integration

// Schema is applied by the service migration, never by the worker.
// next_at is the retry time when queued and the lease deadline when sending.
const Schema = `
CREATE TABLE IF NOT EXISTS vo_outbox (
    project text NOT NULL,
    plugin text NOT NULL,
    id text NOT NULL,
    target_sha256 text NOT NULL,
    event bytea NOT NULL CHECK (octet_length(event) BETWEEN 1 AND 8192),
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'delivered', 'failed')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    next_at timestamptz NOT NULL DEFAULT now(),
    lease uuid,
    message text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project, plugin, id),
    CHECK ((status = 'sending') = (lease IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS vo_outbox_due ON vo_outbox(next_at,project,plugin,id)
    WHERE status IN ('queued','sending');
`
