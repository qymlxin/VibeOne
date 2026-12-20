CREATE TABLE chat_projects (
    project text PRIMARY KEY,
    instance text NOT NULL DEFAULT '',
    engines text[] NOT NULL DEFAULT '{}',
    seen_at timestamptz
);
CREATE TABLE chat_agents (
    project text REFERENCES chat_projects NOT NULL,
    id text NOT NULL,
    name text NOT NULL,
    role text NOT NULL,
    engine text NOT NULL CHECK (engine IN ('codex','claude')),
    ordinal bigint GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY(project,id), UNIQUE(project,name)
);
CREATE TABLE chat_sessions (
    project text REFERENCES chat_projects NOT NULL,
    id text NOT NULL DEFAULT gen_random_uuid()::text,
    title text NOT NULL,
    agents text[] NOT NULL CHECK (cardinality(agents) BETWEEN 1 AND 8),
    pinned boolean NOT NULL DEFAULT false,
    archived boolean NOT NULL DEFAULT false,
    paused boolean NOT NULL DEFAULT false,
    updated bigint NOT NULL,
    ordinal bigint GENERATED ALWAYS AS IDENTITY,
    turns integer NOT NULL DEFAULT 0,
    queued integer NOT NULL DEFAULT 0 CHECK(queued BETWEEN 0 AND 20),
    active boolean NOT NULL DEFAULT false,
    CHECK(NOT archived OR (NOT active AND queued=0)),
    PRIMARY KEY(project,id)
);
CREATE INDEX chat_latest ON chat_sessions(project,updated DESC,ordinal DESC);
CREATE INDEX chat_members ON chat_sessions USING gin(agents);
CREATE TABLE chat_receipts (
    project text REFERENCES chat_projects NOT NULL,
    actor text NOT NULL,
    key uuid NOT NULL,
    digest bytea NOT NULL,
    result text NOT NULL,
    PRIMARY KEY(project,actor,key)
);
CREATE TABLE chat_turns (
    project text NOT NULL,
    session text NOT NULL,
    id text NOT NULL DEFAULT gen_random_uuid()::text,
    seq integer NOT NULL,
    ticket bigint GENERATED ALWAYS AS IDENTITY,
    agent text NOT NULL,
    author text NOT NULL,
    prompt text NOT NULL,
    status text NOT NULL CHECK(status IN ('queued','running','cancelling','cancelled','failed','interrupted','succeeded')),
    answer text NOT NULL DEFAULT '',
    steps jsonb NOT NULL DEFAULT '[]',
    usage jsonb,
    error text NOT NULL DEFAULT '',
    created bigint NOT NULL,
    updated bigint NOT NULL,
    instance text,
    lease bytea,
    expires timestamptz,
    PRIMARY KEY(project,id),
    FOREIGN KEY(project,session) REFERENCES chat_sessions,
    FOREIGN KEY(project,agent) REFERENCES chat_agents,
    UNIQUE(project,session,seq),
    CHECK((status IN ('running','cancelling'))=(lease IS NOT NULL)),
    CHECK((lease IS NULL)=(expires IS NULL) AND (lease IS NULL)=(instance IS NULL))
);
CREATE INDEX chat_fifo ON chat_turns(project,ticket) WHERE status='queued';
CREATE INDEX chat_heads ON chat_turns(project,session,seq) WHERE status='queued';
CREATE UNIQUE INDEX chat_one_lease ON chat_turns(project) WHERE expires IS NOT NULL;
CREATE INDEX chat_expired ON chat_turns(expires) WHERE expires IS NOT NULL;
CREATE TABLE chat_contexts (
    project text NOT NULL,
    session text NOT NULL,
    agent text NOT NULL,
    instance text NOT NULL,
    handle text NOT NULL,
    PRIMARY KEY(project,session,agent),
    FOREIGN KEY(project,session) REFERENCES chat_sessions,
    FOREIGN KEY(project,agent) REFERENCES chat_agents
);
