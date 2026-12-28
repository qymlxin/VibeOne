-- Optional private documents. No foreign key points into an execution table.
CREATE TABLE IF NOT EXISTS vo_library (
    id TEXT PRIMARY KEY NOT NULL,
    project TEXT NOT NULL,
    owner TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('group', 'conversation')),
    updated INTEGER NOT NULL CHECK(updated BETWEEN 1 AND 9007199254740991),
    count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 5000),
    source_hash TEXT UNIQUE NOT NULL
);
CREATE INDEX IF NOT EXISTS vo_library_recent ON vo_library(project,owner,updated DESC,id DESC);

CREATE TABLE IF NOT EXISTS vo_library_entries (
    archive TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 5000),
    kind TEXT NOT NULL CHECK(kind IN ('user', 'agent', 'artifact', 'attachment')),
    timestamp INTEGER NOT NULL CHECK(timestamp BETWEEN 1 AND 9007199254740991),
    sender TEXT NOT NULL,
    sender_index INTEGER NOT NULL CHECK(sender_index BETWEEN 0 AND 5000),
    text TEXT NOT NULL,
    bytes INTEGER NOT NULL CHECK(bytes BETWEEN 0 AND 4194304),
    PRIMARY KEY(archive,seq),
    FOREIGN KEY(archive) REFERENCES vo_library(id) ON DELETE CASCADE,
    CHECK((sender_index=0)=(kind IN ('artifact','attachment'))),
    CHECK((kind='attachment' AND text='') OR
          (kind!='attachment' AND bytes=length(CAST(text AS BLOB)) AND bytes BETWEEN 1 AND 131072))
);
