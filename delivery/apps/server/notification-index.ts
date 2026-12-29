import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type { Action } from '../../packages/contracts/incident-review.ts'
import type { Requirement, Incident, RecordBase } from '../../packages/contracts/model.ts'
import { findingOpen } from '../../packages/contracts/review-threads.ts'
import { reviewConflict } from '../../packages/contracts/model.ts'
import { openQuestions } from '../../packages/contracts/clarifications.ts'
import type { NotificationSource } from '../../packages/contracts/notifications.ts'

// Role audiences cannot collide with configured slug IDs or locally issued tm- IDs.
export const reviewers = '@reviewer'
export const products = '@product'
type Topic = {
  recipient: string
  source: Exclude<NotificationSource, { kind: 'following' }>
  causes: string[]
  restricted?: string[]
  production?: boolean
}
export const operators = '@operator'
// Only identifiers and numeric state are projected. Assignment changes renew a receipt even
// when the same person is assigned again. Progress does not reopen the owner's notification.
function incidentTopics(item: Incident, actions: Action[]): Topic[] {
  const identity = { kind: 'incident' as const, incident: item.id }
  const team = (event: 'claim' | 'review'): Topic => ({
    recipient: operators,
    source: { ...identity, event },
    causes: [event],
  })
  if (item.status === 'open') return [team('claim')]
  if (item.status === 'acknowledged') {
    if (!item.coordinator) return []
    return [
      {
        recipient: item.coordinator.id,
        source: { ...identity, event: 'handover' },
        causes: ['handover'],
      },
    ]
  }
  if (!item.review) return [team('review')]
  const result: Topic[] = []
  const pending = new Map<string, Action[]>()
  const reports: string[] = []
  for (const a of actions) {
    if (a.status !== 'open') continue
    const group = pending.get(a.owner.id) ?? []
    group.push(a)
    pending.set(a.owner.id, group)
    if (a.history.at(-1)?.kind === 'report') reports.push('report/' + a.id + '/' + a.history.length)
  }
  if (reports.length)
    result.push({
      recipient: operators,
      source: { ...identity, event: 'verify', count: reports.length },
      causes: reports,
    })
  for (const [recipient, assigned] of pending) {
    result.push({
      recipient,
      source: {
        ...identity,
        event: 'action',
        count: assigned.length,
        due: assigned.map((a) => a.due).sort()[0]!,
      },
      causes: assigned.map(
        (a) =>
          a.id + '/' + a.history.filter((e) => e.kind === 'assign' || e.kind === 'reopen').length,
      ),
    })
  }
  return result
}

// Pending findings survive rework. A reply changes a reviewer's reminder, never the
// author's receipt. Keep the actual discussion on the requirement.
function findingTopics(item: Requirement, result: Topic[]) {
  const { stage, submittedBy, submittedRevision } = item
  const reviewStage = stage === 'design' ? 'review' : stage === 'development' ? 'codeReview' : stage
  const replies: string[] = []
  if (reviewStage !== 'review' && reviewStage !== 'codeReview') return replies
  const participants = new Set([item.owner])
  if (submittedBy) participants.add(submittedBy.id)
  const causes: string[] = []
  for (const f of item.findings ?? []) {
    if (f.stage !== reviewStage || !findingOpen(f)) continue
    causes.push(
      f.id + '-' + (f.events.findLast((e) => e.action === 'reopen')?.revision ?? f.revision),
    )
    const event = f.events.at(-1)
    if (
      event?.action === 'reply' &&
      participants.has(event.actor.id) &&
      event.submittedRevision === submittedRevision
    )
      replies.push('reply-' + event.revision)
  }
  if (causes.length)
    for (const recipient of participants)
      result.push({
        recipient,
        source: { kind: 'finding', stage: reviewStage, count: causes.length },
        causes,
      })
  return replies
}

function topics(item: Requirement): Topic[] {
  if (item.stage === 'done' || item.status === 'withdrawn') return []
  const result: Topic[] = []
  const byPerson = new Map<string, string[]>([[item.owner, []]])
  for (const task of item.tasks) {
    if (task.status === 'done') continue
    const list = byPerson.get(task.owner) ?? []
    list.push(task.id)
    byPerson.set(task.owner, list)
  }
  for (const [recipient, assigned] of byPerson) {
    const owner = recipient === item.owner
    const tasks = assigned.length
    result.push({
      recipient,
      source: { kind: 'assignment', owner, tasks },
      causes: owner ? ['owner', ...assigned] : assigned,
    })
    if (item.due)
      result.push({
        recipient,
        source: { kind: 'deadline', due: item.due, tasks },
        causes: [item.due],
      })
  }
  const replies = findingTopics(item, result)
  const { stage } = item
  if (stage === 'definition') {
    const unresolved = openQuestions(item.clarifications)
    if (unresolved.length)
      result.push({
        recipient: products,
        source: { kind: 'clarification', count: unresolved.length },
        causes: unresolved.map((q) => q.id + '-' + (q.decisions.at(-1)?.revision ?? q.revision)),
      })
  }
  if (stage === 'review' || stage === 'codeReview' || stage === 'acceptance') {
    const people = [
      item.submittedBy,
      item.designs.at(-1)?.author,
      ...item.tasks.map((t) => t.completedBy),
    ]
    const ids = new Set(people.flatMap((actor) => (actor ? [actor.id] : [])))
    result.push({
      recipient: reviewers,
      source: { kind: 'review', stage, actor: item.submittedBy?.name },
      restricted: [...ids].filter((id) => reviewConflict(item, id)),
      causes: [stage + '-' + item.submittedRevision, ...replies],
    })
  }
  const release = item.releases.at(-1)
  if (release && (release.state === 'requested' || release.state === 'rollbackRequested')) {
    const back = release.state === 'rollbackRequested'
    const actor = back ? release.rollbackBy : release.createdBy
    result.push({
      recipient: reviewers,
      source: { kind: 'review', stage: back ? 'rollback' : 'release', actor: actor?.name },
      restricted: actor ? [actor.id] : [],
      production: release.production,
      causes: [release.id + '-' + release.state],
    })
  }
  return result
}

// Retain only live signals. An ID is never reused, even when the last topic is replaced.
const install = `
CREATE TABLE IF NOT EXISTS notification_versions (
 project TEXT NOT NULL, requirement TEXT NOT NULL, version INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(project,requirement)
);
CREATE TABLE IF NOT EXISTS notification_topics (
 id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, requirement TEXT NOT NULL,
 recipient TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, due TEXT NOT NULL DEFAULT '',
 causes TEXT NOT NULL DEFAULT '[]', restricted TEXT NOT NULL DEFAULT '[]',
 production INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL,
 UNIQUE(project,requirement,recipient,kind)
);
CREATE INDEX IF NOT EXISTS notification_audience ON notification_topics(project,recipient,due);
CREATE TABLE IF NOT EXISTS notification_reads (
 topic INTEGER NOT NULL REFERENCES notification_topics(id) ON DELETE CASCADE,
 project TEXT NOT NULL, member TEXT NOT NULL, phase INTEGER NOT NULL,
 PRIMARY KEY(topic,project,member)
);
CREATE INDEX IF NOT EXISTS favorite_watchers ON favorites(project,requirement,member);
CREATE TRIGGER IF NOT EXISTS notification_unfollow AFTER DELETE ON favorites
BEGIN
 DELETE FROM notification_topics WHERE project=OLD.project AND requirement=OLD.requirement
   AND recipient=OLD.member AND kind='following';
END;
CREATE TRIGGER IF NOT EXISTS notification_follow AFTER INSERT ON audit
WHEN NEW.requirement IS NOT NULL AND EXISTS (
 SELECT 1 FROM favorites WHERE project=NEW.project AND requirement=NEW.requirement
) AND (NEW.type='requirement.withdraw' OR NOT EXISTS (
 SELECT 1 FROM requirement_queue WHERE project=NEW.project AND id=NEW.requirement AND status='withdrawn'
))
BEGIN
 DELETE FROM notification_topics WHERE project=NEW.project AND requirement=NEW.requirement
   AND kind='following' AND recipient<>json_extract(NEW.actor,'$.id');
 INSERT INTO notification_topics(project,requirement,recipient,kind,at,source)
 SELECT NEW.project, NEW.requirement, member, 'following', NEW.at,
   json_object('kind','following','event',NEW.type,'actor',json_extract(NEW.actor,'$.name'),'sequence',NEW.seq)
 FROM favorites WHERE project=NEW.project AND requirement=NEW.requirement
   AND member<>json_extract(NEW.actor,'$.id');
END;
`

// The caller owns the same transaction as the corresponding requirement change.
export class NotificationIndex {
  private readonly actions: StatementSync
  private readonly existing: StatementSync
  private readonly remove: StatementSync
  private readonly add: StatementSync
  private readonly narrow: StatementSync
  private readonly record: StatementSync
  constructor(db: DatabaseSync) {
    // Replace the pre-withdrawal trigger once, within Store's bootstrap transaction.
    if (
      db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='notification_follow' AND instr(sql,'withdrawn')=0",
        )
        .get()
    )
      db.exec('DROP TRIGGER notification_follow')
    db.exec(install)
    if (
      !db
        .prepare("SELECT 1 FROM pragma_table_info('notification_versions') WHERE name='generation'")
        .get()
    )
      db.exec('ALTER TABLE notification_versions ADD COLUMN generation INTEGER NOT NULL DEFAULT 1')
    this.actions = db.prepare(
      "SELECT json_extract(body,'$.actions') actions FROM records WHERE project=? AND kind='incidentBook' AND id=?",
    )
    this.existing = db.prepare(
      "SELECT id,recipient,kind,causes,source,restricted,production,due FROM notification_topics WHERE project=? AND requirement=? AND kind<>'following'",
    )
    this.remove = db.prepare('DELETE FROM notification_topics WHERE id=?')
    this.add =
      db.prepare(`INSERT INTO notification_topics(project,requirement,recipient,kind,at,due,causes,restricted,production,source)
     VALUES(?,?,?,?,?,?,?,?,?,?)`)
    this.narrow = db.prepare('UPDATE notification_topics SET causes=?, source=? WHERE id=?')
    this.record = db.prepare(
      'INSERT OR REPLACE INTO notification_versions(project,requirement,version,generation) VALUES(?,?,?,2)',
    )
    // A database may include requirements written before this projection was installed.
    const stale =
      db.prepare(`SELECT r.project,r.body FROM records r LEFT JOIN notification_versions v
     ON v.project=r.project AND v.requirement=r.id
     WHERE r.kind='requirement' AND (v.version IS NULL OR v.version<>r.version OR v.generation<2)`)
    for (const row of stale.iterate()) {
      const item = JSON.parse(String(row.body)) as Requirement
      if (item.id && item.owner && item.updatedAt) this.update(String(row.project), item)
    }
    // @ cannot start a requirement key. Keep the existing receipt table compatible on upgrade.
    const missing =
      db.prepare(`SELECT r.project,r.body FROM records r LEFT JOIN notification_versions v
    ON v.project=r.project AND v.requirement='@incident/'||r.id
    WHERE r.kind='incident' AND (v.version IS NULL OR v.version<>r.version)`)
    for (const row of missing.iterate()) {
      const item = JSON.parse(String(row.body)) as Incident
      if (item.id && item.status && item.updatedAt) this.incident(String(row.project), item)
    }
  }
  incident(project: string, item: Incident) {
    const actions: Action[] = item.review?.pending
      ? JSON.parse(String(this.actions.get(project, item.id)?.actions ?? '[]'))
      : []
    this.refresh(project, { ...item, id: '@incident/' + item.id }, incidentTopics(item, actions))
  }
  update(project: string, item: Requirement) {
    this.refresh(project, item, topics(item))
  }
  private refresh(project: string, item: RecordBase, next: Topic[]) {
    const old = new Map(
      this.existing.all(project, item.id).map((row) => [row.recipient + '/' + row.kind, row]),
    )
    for (const { recipient, source, causes, restricted = [], production = false } of next) {
      const due = 'due' in source ? source.due : ''
      const key = recipient + '/' + source.kind
      const prior = old.get(key)
      const detail = JSON.stringify(source)
      const encoded = JSON.stringify(causes)
      const exclusions = JSON.stringify(restricted)
      if (prior) {
        old.delete(key)
        const before = new Set<string>(JSON.parse(String(prior.causes)))
        // A shrinking assignment or question list does not erase a personal read receipt.
        if (
          prior.due === due &&
          prior.restricted === exclusions &&
          prior.production === Number(production) &&
          causes.every((c) => before.has(c))
        ) {
          if (prior.causes !== encoded || prior.source !== detail)
            this.narrow.run(encoded, detail, prior.id!)
          continue
        }
        this.remove.run(prior.id!)
      }
      this.add.run(
        project,
        item.id,
        recipient,
        source.kind,
        item.updatedAt,
        due,
        encoded,
        exclusions,
        Number(production),
        detail,
      )
    }
    for (const row of old.values()) this.remove.run(row.id!)
    this.record.run(project, item.id, item.version)
  }
}
