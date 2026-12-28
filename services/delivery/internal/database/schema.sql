CREATE TABLE vo_counters(project text PRIMARY KEY, n bigint NOT NULL CHECK(n>0));
CREATE TABLE vo_sessions (
 digest bytea PRIMARY KEY, member text NOT NULL, credential bytea NOT NULL,
 revision text NOT NULL, expires timestamptz NOT NULL
);
CREATE INDEX vo_session_expiry ON vo_sessions(expires);
CREATE TABLE vo_login_attempts (bucket text PRIMARY KEY, window_start timestamptz NOT NULL, hits integer NOT NULL);
CREATE TABLE vo_requirements (
 project text NOT NULL, id text NOT NULL,
 ordinal bigint GENERATED ALWAYS AS IDENTITY,
 body jsonb NOT NULL,
 stage text GENERATED ALWAYS AS (body->>'stage') STORED,
 owner text GENERATED ALWAYS AS (body->>'owner') STORED,
 title text GENERATED ALWAYS AS (body->>'title') STORED,
 updated text GENERATED ALWAYS AS (body->>'updatedAt') STORED,
 PRIMARY KEY(project,id), CHECK (body->>'id'=id)
);
CREATE INDEX vo_latest ON vo_requirements(project,updated DESC,ordinal DESC);
CREATE INDEX vo_active ON vo_requirements(project,updated DESC,ordinal DESC) WHERE stage<>'done';
CREATE INDEX vo_owned ON vo_requirements(project,owner) WHERE stage<>'done';
CREATE INDEX vo_review ON vo_requirements(project,stage) WHERE stage IN ('review','codeReview','acceptance','release');
CREATE INDEX vo_participants ON vo_requirements USING gin((body->'tasks') jsonb_path_ops) WHERE stage<>'done';
CREATE UNIQUE INDEX vo_manual_holder ON vo_requirements(project)
 WHERE body->>'stage' IN ('release','observation')
 AND body->'releases'->-1->>'state' IN ('approved','deploying','failed','observing','rollbackRequested','rollbackApproved','rollingBack','rollbackFailed');
CREATE TABLE vo_intake (
 project text NOT NULL, id text NOT NULL, body jsonb NOT NULL,
 PRIMARY KEY(project,id), CHECK(body->>'id'=id)
);
CREATE UNIQUE INDEX vo_source ON vo_intake(project,(body->>'source'),(body->>'externalId'));
CREATE INDEX vo_pending ON vo_intake(project,(body->>'state'),(body->>'updatedAt') DESC,id);
CREATE INDEX vo_sources ON vo_intake(project,(body->>'requirement'));
CREATE TABLE vo_comments (
 project text NOT NULL, id text NOT NULL, requirement text NOT NULL, body jsonb NOT NULL,
 PRIMARY KEY(project,id), FOREIGN KEY(project,requirement) REFERENCES vo_requirements(project,id)
);
CREATE INDEX vo_comments_for ON vo_comments(project,requirement,(body->>'createdAt') DESC,id);
CREATE TABLE vo_requests (
 project text NOT NULL, member text NOT NULL, key text NOT NULL, payload bytea NOT NULL,
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,member,key)
);
CREATE TABLE vo_audit (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project text NOT NULL, actor text NOT NULL, name text NOT NULL, type text NOT NULL,
 subject text NOT NULL, requirement text NOT NULL, note text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX vo_activity ON vo_audit(project,seq DESC);
CREATE INDEX vo_timeline ON vo_audit(project,requirement,seq DESC);
