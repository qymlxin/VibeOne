// Package reviewassist coordinates read-only reviewer jobs for the existing SDK worker.
// The HTTP host authenticates the caller, owns the transaction and records audit events.
package reviewassist

// Schema is applied by the host migration chain. The project row doubles as a
// scheduling lock so different API replicas can never lease the same work.
const Schema = `
CREATE TABLE vo_review_hosts (
 project text PRIMARY KEY,
 instance text NOT NULL DEFAULT '',
 engines text[] NOT NULL DEFAULT '{}',
 seen_at timestamptz
);
CREATE TABLE vo_review_runs (
 project text NOT NULL REFERENCES vo_review_hosts(project),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 ordinal bigint GENERATED ALWAYS AS IDENTITY,
 requirement text NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 requester text NOT NULL,
 requester_name text NOT NULL,
 engine text NOT NULL CHECK(engine IN ('codex','claude')),
 status text NOT NULL CHECK(status IN ('queued','running','cancelling','cancelled','succeeded','failed','interrupted')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 started_at timestamptz,
 finished_at timestamptz,
 expires_at timestamptz,
 lease bytea,
 instruction text NOT NULL DEFAULT '',
 steps jsonb NOT NULL DEFAULT '[]',
 summary text NOT NULL DEFAULT '',
 error text NOT NULL DEFAULT '',
 PRIMARY KEY(project,id),
 FOREIGN KEY(project,requirement) REFERENCES vo_requirements(project,id),
 CHECK ((status IN ('running','cancelling')) = (lease IS NOT NULL)),
 CHECK ((status IN ('queued','running','cancelling')) = (expires_at IS NOT NULL)),
 CHECK ((expires_at IS NULL) = (finished_at IS NOT NULL)),
 CHECK (status='queued' OR instruction=''),
 CHECK (status='succeeded' OR summary=''),
 CHECK (jsonb_typeof(steps)='array' AND jsonb_array_length(steps)<=100)
);
CREATE UNIQUE INDEX vo_review_one ON vo_review_runs(project,requirement)
 WHERE status IN ('queued','running','cancelling');
CREATE UNIQUE INDEX vo_review_lease ON vo_review_runs(project)
 WHERE status IN ('running','cancelling');
CREATE INDEX vo_review_expiry ON vo_review_runs(project,expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX vo_review_day ON vo_review_runs(project,started_at) WHERE started_at IS NOT NULL;
CREATE INDEX vo_review_queue ON vo_review_runs(project,ordinal) WHERE status='queued';
CREATE INDEX vo_review_recent ON vo_review_runs(project,requirement,ordinal DESC);
`
