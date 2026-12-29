CREATE TABLE IF NOT EXISTS chat_project_records (
    project text REFERENCES chat_projects NOT NULL,
    collection text NOT NULL,
    id uuid NOT NULL,
    revision uuid NOT NULL,
    updated bigint NOT NULL,
    value text NOT NULL CHECK(octet_length(value) BETWEEN 1 AND 24576),
    PRIMARY KEY (project,collection,id)
);
CREATE INDEX IF NOT EXISTS chat_project_records_latest
    ON chat_project_records(project,collection,updated DESC,id);
