-- Original VibeOne storage migrations 0001 to 0005 at 2820a8a for synthetic fixtures only.
CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_path TEXT NOT NULL REFERENCES workspaces(path),
    revision INTEGER NOT NULL CHECK (revision > 0),
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE event_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT REFERENCES sessions(id),
    kind TEXT NOT NULL,
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX session_events ON event_log(session_id, seq);

CREATE TABLE catalog (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    value TEXT NOT NULL CHECK(json_valid(value)),
    updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
    PRIMARY KEY(kind,id)
);

CREATE TABLE notification_outbox (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    state TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX pending_notifications ON notification_outbox(state,available_at);

CREATE TABLE attachments (
 id TEXT PRIMARY KEY NOT NULL,
 session_id TEXT NOT NULL REFERENCES sessions(id),
 name TEXT NOT NULL,
 mime_type TEXT NOT NULL,
 kind TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 size INTEGER NOT NULL CHECK(size >= 0 AND size <= 4194304),
 data BLOB NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 UNIQUE(session_id,sha256,name)
);
CREATE INDEX session_attachments ON attachments(session_id);

CREATE TABLE conversation_records (
 session_id TEXT NOT NULL REFERENCES sessions(id),
 history_order INTEGER NOT NULL CHECK(history_order > 0),
 history_revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('message','tool')),
 record_id TEXT NOT NULL,
 role TEXT NOT NULL,
 run_id TEXT NOT NULL,
 pending INTEGER NOT NULL DEFAULT 0,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 PRIMARY KEY(session_id,history_order)
);
CREATE INDEX history_identity ON conversation_records(session_id,kind,record_id,role,run_id);
CREATE TABLE conversation_history_state (
 session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id),
 state TEXT NOT NULL CHECK(json_valid(state))
);
