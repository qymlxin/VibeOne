CREATE TABLE IF NOT EXISTS vo_personal_projects (
    id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=33 AND substr(id,1,1)='P'),
    owner TEXT NOT NULL CHECK(owner='owner'),
    name TEXT NOT NULL,
    folded TEXT NOT NULL UNIQUE,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
    runner BLOB NOT NULL UNIQUE CHECK(length(runner)=32),
    created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vo_personal_project_receipts (
    owner TEXT NOT NULL,
    receipt TEXT NOT NULL,
    fingerprint BLOB NOT NULL CHECK(length(fingerprint)=32),
    project TEXT NOT NULL REFERENCES vo_personal_projects(id),
    PRIMARY KEY(owner,receipt)
);
