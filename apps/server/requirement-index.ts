// One projection for both migration and incremental updates. Expressions are fixed
// schema code, never project or request input. Records remain authoritative.
const last = "json_extract(body,'$.releases[#-1].state')"
const waiting = last + " IN ('requested','rollbackRequested')"
const fields = {
  version: 'version',
  updated: 'updated',
  status: 'status',
  resource: 'resource',
  title: "json_extract(body,'$.title')",
  owner: "json_extract(body,'$.owner')",
  priority: "json_extract(body,'$.priority')",
  due: "json_extract(body,'$.due')",
  submitter: "json_extract(body,'$.submittedBy.id')",
  author: "json_extract(body,'$.designs[#-1].author.id')",
  released: "status IN ('release','observation','done') OR json_array_length(body,'$.releases')>0",
  needs_review: "status IN ('review','codeReview','acceptance') OR " + waiting,
  approving: 'coalesce(' + waiting + ',0)',
  production: "json_extract(body,'$.releases[#-1].production')",
  proposed_by:
    'CASE WHEN ' +
    last +
    "='rollbackRequested' THEN json_extract(body,'$.releases[#-1].rollbackBy.id') ELSE json_extract(body,'$.releases[#-1].createdBy.id') END",
}
const columns = Object.keys(fields)
function projectRow(initial: boolean) {
  const scope = initial ? "kind='requirement'" : "rowid=NEW.rowid AND kind='requirement'"
  const update = initial
    ? ' ORDER BY rowid'
    : ' ON CONFLICT(project,id) DO UPDATE SET ' + columns.map((c) => c + '=excluded.' + c).join(',')
  const owners = initial ? "r.kind='requirement'" : "r.rowid=NEW.rowid AND r.kind='requirement'"
  return `
    INSERT INTO requirement_queue(project,id,${columns.join(',')})
      SELECT project,id,${Object.values(fields).join(',')} FROM records WHERE ${scope}${update};
    INSERT INTO requirement_people(project,id,person,relation)
      SELECT r.project,r.id,json_extract(t.value,'$.owner'),'open'
        FROM records r JOIN json_each(r.body,'$.tasks') t
        WHERE ${owners} AND json_extract(t.value,'$.status')<>'done'
          AND json_extract(t.value,'$.owner') IS NOT NULL
      UNION
      SELECT r.project,r.id,json_extract(t.value,'$.completedBy.id'),'completed'
        FROM records r JOIN json_each(r.body,'$.tasks') t
        WHERE ${owners} AND json_extract(t.value,'$.completedBy.id') IS NOT NULL;
  `
}
export const requirementIndex = `
 CREATE TABLE requirement_queue (
   ordinal INTEGER PRIMARY KEY,
   project TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,updated TEXT NOT NULL,
   status TEXT,resource TEXT,title TEXT,owner TEXT,priority INTEGER,due TEXT,
   submitter TEXT,author TEXT,released INTEGER,needs_review INTEGER,approving INTEGER,
   production INTEGER,proposed_by TEXT,
   UNIQUE(project,id)
 );
 CREATE TABLE requirement_people (
   project TEXT NOT NULL,id TEXT NOT NULL,person TEXT NOT NULL,relation TEXT NOT NULL,
   PRIMARY KEY(project,id,person,relation),
   FOREIGN KEY(project,id) REFERENCES requirement_queue(project,id) ON DELETE CASCADE
 ) WITHOUT ROWID;
 ${projectRow(true)}
 CREATE INDEX queue_recent ON requirement_queue(project,updated DESC,ordinal DESC);
 CREATE INDEX queue_review ON requirement_queue(project,needs_review,updated DESC,ordinal DESC);
 CREATE INDEX queue_released ON requirement_queue(project,released,updated DESC,ordinal DESC);
 CREATE INDEX queue_owner ON requirement_queue(project,owner,id);
 CREATE INDEX queue_people ON requirement_people(project,person,relation,id);
 CREATE TRIGGER queue_create AFTER INSERT ON records WHEN NEW.kind='requirement'
 BEGIN
   ${projectRow(false)}
 END;
 CREATE TRIGGER queue_save AFTER UPDATE ON records WHEN NEW.kind='requirement' OR OLD.kind='requirement'
 BEGIN
   DELETE FROM requirement_people WHERE project=OLD.project AND id=OLD.id AND OLD.kind='requirement';
   DELETE FROM requirement_queue WHERE OLD.kind='requirement' AND project=OLD.project AND id=OLD.id
     AND (NEW.kind<>OLD.kind OR NEW.project<>OLD.project OR NEW.id<>OLD.id);
   ${projectRow(false)}
 END;
 CREATE TRIGGER queue_delete AFTER DELETE ON records WHEN OLD.kind='requirement'
 BEGIN
   DELETE FROM requirement_queue WHERE project=OLD.project AND id=OLD.id;
 END;
`
