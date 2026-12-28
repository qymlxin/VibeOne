-- Connection-local only. No grant, token digest or task eligibility is
-- committed to the user's database, including its journal or snapshots.
PRAGMA temp_store = MEMORY;
CREATE TEMP TABLE vo_desktop_grant (
    slot INTEGER PRIMARY KEY CHECK(slot=1),
    project TEXT NOT NULL,
    generation TEXT NOT NULL,
    credential BLOB NOT NULL CHECK(length(credential)=32),
    engines TEXT NOT NULL,
    announced INTEGER NOT NULL DEFAULT 0 CHECK(announced IN (0,1)),
    UNIQUE(project,generation)
);
CREATE TEMP TABLE vo_desktop_turns (
    project TEXT NOT NULL,
    turn TEXT NOT NULL,
    generation TEXT NOT NULL,
    PRIMARY KEY(project,turn),
    FOREIGN KEY(project,generation) REFERENCES vo_desktop_grant(project,generation) ON DELETE CASCADE
) WITHOUT ROWID;
-- Release completed or cancelled tags as the user works. The TEMP trigger is
-- confined to this connection and never changes the on-disk schema.
CREATE TEMP TRIGGER vo_desktop_retire AFTER UPDATE OF status ON main.turns
WHEN NEW.status IN ('interrupted','failed','succeeded','cancelled')
BEGIN
    DELETE FROM vo_desktop_turns WHERE project=NEW.project AND turn=NEW.id;
END;
