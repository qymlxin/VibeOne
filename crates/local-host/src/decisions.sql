-- Only a live callback retains its sanitized prompt or answer.
CREATE TABLE IF NOT EXISTS tool_requests (
    project TEXT NOT NULL,
    id TEXT NOT NULL,
    turn TEXT NOT NULL,
    session TEXT NOT NULL,
    actor TEXT NOT NULL,
    tool TEXT NOT NULL CHECK(tool IN ('Write','Edit','AskUserQuestion')),
    expires BIGINT NOT NULL,
    updated BIGINT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','allowed','denied','expired','cancelled')),
    prompt TEXT,
    response TEXT,
    PRIMARY KEY(project,id),
    FOREIGN KEY(project,turn) REFERENCES turns(project,id) ON DELETE CASCADE,
    CHECK (state<>'pending' OR (prompt IS NOT NULL AND response IS NULL)),
    CHECK (prompt IS NOT NULL OR response IS NULL)
);
CREATE INDEX IF NOT EXISTS tool_recent ON tool_requests(project,actor,updated DESC,id);
CREATE INDEX IF NOT EXISTS tool_history ON tool_requests(project,turn);
CREATE UNIQUE INDEX IF NOT EXISTS tool_live ON tool_requests(project,turn) WHERE prompt IS NOT NULL;
CREATE INDEX IF NOT EXISTS tool_deadlines ON tool_requests(expires) WHERE prompt IS NOT NULL;
