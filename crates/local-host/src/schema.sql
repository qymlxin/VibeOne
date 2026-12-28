CREATE TABLE agents(
 project TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
 role TEXT NOT NULL, engine TEXT NOT NULL CHECK(engine IN ('codex','claude')),
 PRIMARY KEY(project,id), UNIQUE(project,name)
);
CREATE TABLE sessions(
 project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL,
 pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
 paused INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(project,id)
);
CREATE INDEX recent_sessions ON sessions(project,updated DESC);
CREATE TABLE members(
 project TEXT NOT NULL, session TEXT NOT NULL, agent TEXT NOT NULL,
 position INTEGER NOT NULL, instance TEXT, context TEXT,
 PRIMARY KEY(project,session,agent), UNIQUE(project,session,position),
 FOREIGN KEY(project,session) REFERENCES sessions(project,id),
 FOREIGN KEY(project,agent) REFERENCES agents(project,id),
 CHECK ((instance IS NULL)=(context IS NULL))
);
CREATE INDEX agent_sessions ON members(project,agent);
CREATE TABLE turns(
 ordinal INTEGER PRIMARY KEY, project TEXT NOT NULL, session TEXT NOT NULL,
 id TEXT NOT NULL, seq INTEGER NOT NULL, agent TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('queued','running','cancelling','cancelled','failed','interrupted','succeeded')),
 created INTEGER NOT NULL, updated INTEGER NOT NULL, answer TEXT NOT NULL DEFAULT '',
 steps TEXT NOT NULL DEFAULT '[]', error TEXT, usage TEXT,
 holder TEXT, lease BLOB, expires INTEGER,
 UNIQUE(project,id), UNIQUE(project,session,seq),
 FOREIGN KEY(project,session,agent) REFERENCES members(project,session,agent),
 CHECK ((status IN ('running','cancelling'))=(lease IS NOT NULL)),
 CHECK ((lease IS NULL)=(expires IS NULL) AND (lease IS NULL)=(holder IS NULL))
);
CREATE UNIQUE INDEX single_lease ON turns(project) WHERE lease IS NOT NULL;
CREATE INDEX fifo ON turns(project,ordinal) WHERE status='queued';
CREATE INDEX heads ON turns(project,session,seq) WHERE status='queued';
CREATE INDEX deadlines ON turns(expires) WHERE expires IS NOT NULL;
CREATE TABLE nodes(project TEXT PRIMARY KEY,instance TEXT NOT NULL,engines TEXT NOT NULL,seen INTEGER NOT NULL);
CREATE TABLE receipts(
 project TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL,
 fingerprint BLOB NOT NULL, result TEXT NOT NULL,
 PRIMARY KEY(project,actor,key)
);
PRAGMA application_id = 1448035121;
PRAGMA user_version = 1;
