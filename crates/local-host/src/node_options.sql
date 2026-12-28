-- A v1 node record can predate input negotiation. Match its exact contact
-- marker instead of assuming the absence of a declaration means support.
CREATE TABLE IF NOT EXISTS vo_node_inputs (
    project TEXT PRIMARY KEY REFERENCES nodes(project) ON DELETE CASCADE,
    instance TEXT NOT NULL,
    seen INTEGER NOT NULL,
    effort INTEGER NOT NULL CHECK(effort IN (0,1)),
    jpeg INTEGER NOT NULL CHECK(jpeg IN (0,1))
) WITHOUT ROWID;
