-- Match the existing contact marker exactly. Older Hosts can continue to
-- refresh chat_projects without accidentally renewing input declarations.
CREATE TABLE IF NOT EXISTS chat_node_inputs (
    project text PRIMARY KEY REFERENCES chat_projects(project) ON DELETE CASCADE,
    instance text NOT NULL,
    seen_at timestamptz NOT NULL,
    effort boolean NOT NULL,
    jpeg boolean NOT NULL
);
