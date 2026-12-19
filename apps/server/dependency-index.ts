// One row per decision. Index both directions and retain released pairs for history.
// Partial indexes also avoid visiting unrelated record types during traversal.
const decisions = "type IN ('requirement.dependencyAdd','requirement.dependencyRemove')"
export const dependencyIndexes = `
 CREATE UNIQUE INDEX IF NOT EXISTS dependency_pair ON records(project,requirement,json_extract(body,'$.upstream'))
   WHERE kind='dependency' AND status='linked';
 CREATE INDEX IF NOT EXISTS dependency_upstream ON records(project,json_extract(body,'$.upstream'),requirement)
   WHERE kind='dependency' AND status='linked';
 CREATE INDEX IF NOT EXISTS dependency_history ON records(project,json_extract(body,'$.upstream'),updated DESC)
   WHERE kind='dependency';
 CREATE INDEX IF NOT EXISTS dependency_changes ON audit(project,requirement,seq DESC) WHERE ${decisions};
`
export const lastDependencyChange =
  'SELECT seq FROM audit WHERE project=? AND requirement=? AND ' +
  decisions +
  ' ORDER BY seq DESC LIMIT 1'

// A missing or withdrawn prerequisite must never count as delivered.
// SQLite may otherwise scan every project link by status for each visited node.
function edges(
  index: 'dependency_pair' | 'dependency_upstream',
  project: ':project' | '?' = ':project',
) {
  return `
 SELECT e.rowid AS edge,e.requirement AS downstream,json_extract(e.body,'$.upstream') AS upstream
 FROM records AS e INDEXED BY ${index}
 WHERE e.project=${project} AND e.kind='dependency' AND e.status='linked'
 AND NOT EXISTS (SELECT 1 FROM requirement_queue q
     WHERE q.project=e.project AND q.id=json_extract(e.body,'$.upstream') AND q.status='done')`
}
export const pendingDependencies = edges('dependency_pair')
export const pendingQueue = edges('dependency_pair', '?')
export const pendingDownstream = edges('dependency_upstream')
