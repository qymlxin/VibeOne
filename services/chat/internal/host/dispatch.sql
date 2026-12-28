-- Keep v1 rows intact. Only new submissions have an authenticated author.
CREATE TABLE IF NOT EXISTS chat_turn_meta (
    project TEXT NOT NULL,
    turn TEXT NOT NULL,
    actor TEXT NOT NULL,
    batch TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 8),
    total INTEGER NOT NULL CHECK(total BETWEEN position AND 8),
    image_count INTEGER NOT NULL DEFAULT 0 CHECK(image_count BETWEEN 0 AND 2),
    effort TEXT NOT NULL DEFAULT '' CHECK(effort IN ('','low','medium','high')),
    PRIMARY KEY (project,turn),
    FOREIGN KEY (project,turn) REFERENCES chat_turns(project,id) ON DELETE CASCADE
);

-- A moved item keeps its history sequence. Unmoved v1 rows need no migration.
CREATE TABLE IF NOT EXISTS chat_turn_order (
    project TEXT NOT NULL,
    turn TEXT NOT NULL,
    place INTEGER NOT NULL CHECK(place>0),
    PRIMARY KEY (project,turn),
    FOREIGN KEY(project,turn) REFERENCES chat_turns(project,id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_turn_images (
    project TEXT NOT NULL,
    batch TEXT NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY(project,batch),
    FOREIGN KEY(project,batch) REFERENCES chat_turns(project,id) ON DELETE CASCADE
);
