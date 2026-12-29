CREATE TABLE IF NOT EXISTS vo_project_records (
    project TEXT NOT NULL,
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    revision TEXT NOT NULL,
    updated INTEGER NOT NULL,
    value TEXT NOT NULL CHECK(octet_length(value) BETWEEN 1 AND 24576),
    PRIMARY KEY (project,collection,id)
);
CREATE INDEX IF NOT EXISTS vo_project_records_latest
    ON vo_project_records(project,collection,updated DESC,id);
