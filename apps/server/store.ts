import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { NotificationIndex } from './notification-index.ts'
import { randomUUID } from 'node:crypto'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  Actor,
  AuditEvent,
  EntityMap,
  Kind,
  RecordBase,
} from '../../packages/contracts/model.ts'
import { dependencyIndexes } from './dependency-index.ts'
import { responseIndex } from './response-metrics.ts'
import { requirementIndex } from './requirement-index.ts'
import { conflict, notFound } from './errors.ts'

type Payload<K extends Kind> = Omit<EntityMap[K], keyof RecordBase>
export type Filters = {
  requirement?: string
  status?: string
  resource?: string
  limit?: number
  offset?: number
}
type EventInput = Pick<AuditEvent, 'type' | 'subject' | 'note' | 'requirement'>

// Keep identity and revision in indexed columns. Each aggregate belongs to exactly one project.
const schema = [
  `CREATE TABLE records (
  project TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  version INTEGER NOT NULL, updated TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
  requirement TEXT GENERATED ALWAYS AS (json_extract(body,'$.requirement')) VIRTUAL,
  status TEXT GENERATED ALWAYS AS (coalesce(json_extract(body,'$.status'),json_extract(body,'$.state'),json_extract(body,'$.stage'))) VIRTUAL,
  resource TEXT GENERATED ALWAYS AS (json_extract(body,'$.resource')) VIRTUAL,
  PRIMARY KEY(project,kind,id)
);
CREATE INDEX records_latest ON records(project,kind,updated DESC);
CREATE INDEX by_requirement ON records(project,kind,requirement,updated DESC);
CREATE INDEX by_state ON records(project,kind,status,updated DESC);
CREATE INDEX by_resource ON records(project,kind,resource,updated DESC);
CREATE UNIQUE INDEX single_attempt ON records(project,requirement) WHERE kind='run' AND status IN ('queued','running','cancelling');
CREATE TABLE counters(project TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT NOT NULL,actor TEXT NOT NULL,
  type TEXT NOT NULL,subject TEXT NOT NULL,requirement TEXT,note TEXT NOT NULL,at TEXT NOT NULL
);
CREATE INDEX audit_project ON audit(project,seq DESC);
CREATE INDEX audit_subject ON audit(project,requirement,seq DESC);
CREATE TABLE favorites (project TEXT,member TEXT,requirement TEXT,PRIMARY KEY(project,member,requirement));
CREATE TABLE leases (project TEXT,run TEXT,token TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(project,run));
CREATE TABLE requests (project TEXT,actor TEXT,request TEXT,digest TEXT NOT NULL,result TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(project,actor,request));`,
  'CREATE TABLE run_context(project TEXT,run TEXT,prompt TEXT NOT NULL,PRIMARY KEY(project,run));',
  `CREATE INDEX follows_origin ON records(project,json_extract(body,'$.follows.id')) WHERE kind='requirement';
CREATE VIEW requirement_links AS
  SELECT project,json_extract(body,'$.follows.id') AS origin,id AS target,
    'scope' AS via,id AS subject,json_extract(body,'$.follows.reason') AS reason,
    json_extract(body,'$.follows.version') AS originVersion, json_extract(body,'$.createdAt') AS linked
  FROM records WHERE kind='requirement' AND json_extract(body,'$.follows.id') IS NOT NULL
  UNION ALL
  SELECT i.project,i.requirement,s.requirement,'incident',i.id,json_extract(i.body,'$.title'),NULL,s.updated
  FROM records i JOIN records s ON i.project=s.project AND s.id=json_extract(i.body,'$.intake')
    AND s.kind='intake' AND json_extract(s.body,'$.state')='linked' AND json_extract(s.body,'$.source')='incident'
    AND json_extract(s.body,'$.externalId')=i.id
  WHERE i.kind='incident' AND i.requirement<>s.requirement;`,
  `CREATE INDEX runner_starts ON records(project,json_extract(body,'$.startedAt')) WHERE kind='run';`,
  `CREATE TABLE project_members (
    id TEXT PRIMARY KEY, project TEXT NOT NULL, request TEXT NOT NULL,
    name TEXT NOT NULL, roles TEXT NOT NULL CHECK(json_valid(roles)), version INTEGER NOT NULL,
    invite TEXT UNIQUE, deadline TEXT, credential TEXT UNIQUE,
    UNIQUE(project,request),
    CHECK((invite IS NULL)=(deadline IS NULL) AND (credential IS NULL OR invite IS NULL))
  );`,
  requirementIndex,
]
function decode<T>(row: Record<string, unknown>): T {
  return JSON.parse(String(row.body)) as T
}

// A TEXT read can stop at the first embedded NUL in a legacy audit note.
// Fetch the whole UTF-8 value for both history views and referenced completions.
export const auditFields =
  'seq,project,actor,type,subject,requirement,CAST(note AS BLOB) AS note,at'

export function auditEntry(row: Record<string, unknown>): AuditEvent {
  if (!(row.note instanceof Uint8Array)) throw Error('Expected audit note bytes')
  return {
    seq: Number(row.seq),
    project: String(row.project),
    actor: JSON.parse(String(row.actor)),
    type: String(row.type),
    subject: String(row.subject),
    requirement: row.requirement ? String(row.requirement) : undefined,
    note: Buffer.from(row.note).toString('utf8'),
    at: String(row.at),
  }
}

export class Store {
  readonly db: DatabaseSync
  readonly now: () => string
  onEvent?: (event: AuditEvent) => void
  private readonly notifications: NotificationIndex
  private writing = false
  constructor(file: string, now = () => new Date().toISOString()) {
    this.now = now
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    try {
      const version = () => {
        const n = Number(this.db.prepare('PRAGMA user_version').get()?.user_version)
        if (n > schema.length) throw new Error('Database version is newer than this server')
        if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid database version')
        return n
      }
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF')
      version()
      if (file !== ':memory:') chmodSync(file, 0o600)
      this.db.exec(
        'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA cache_size=-16384',
      )
      this.notifications = this.atomic(() => {
        // Re-check after acquiring the write lock.
        for (let i = version(); i < schema.length; i++) {
          this.db.exec(schema[i]!)
          this.db.exec('PRAGMA user_version=' + (i + 1))
        }
        this.db.exec(dependencyIndexes)
        this.db.exec(responseIndex)
        return new NotificationIndex(this.db)
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  close() {
    this.db.close()
  }
  atomic<T>(action: () => T): T {
    if (this.writing) throw Error('Nested transaction')
    this.db.exec('BEGIN IMMEDIATE')
    this.writing = true
    try {
      const result = action()
      if (result instanceof Promise)
        throw Error('Do not await external effects inside a transaction')
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.writing = false
    }
  }
  private checkWrite() {
    if (!this.writing) throw Error('Transaction required')
  }
  nextId(project: string) {
    this.checkWrite()
    const row = this.db
      .prepare(
        'INSERT INTO counters VALUES(?,1) ON CONFLICT(project) DO UPDATE SET value=value+1 RETURNING value',
      )
      .get(project)
    return project + '-' + row!.value
  }
  insert<K extends Kind>(
    project: string,
    kind: K,
    data: Payload<K>,
    id: string = randomUUID(),
  ): EntityMap[K] {
    this.checkWrite()
    const at = this.now()
    const record = { ...data, id, version: 1, createdAt: at, updatedAt: at } as EntityMap[K]
    this.db
      .prepare('INSERT INTO records(project,kind,id,version,updated,body) VALUES(?,?,?,1,?,?)')
      .run(project, kind, id, at, JSON.stringify(record))
    if (kind === 'requirement')
      this.notifications.update(project, record as EntityMap['requirement'])
    if (kind === 'incident') this.notifications.incident(project, record as EntityMap['incident'])
    return record
  }
  save<K extends Kind>(project: string, kind: K, data: EntityMap[K]): EntityMap[K] {
    this.checkWrite()
    const next = { ...data, version: data.version + 1, updatedAt: this.now() }
    const result = this.db
      .prepare(
        'UPDATE records SET body=?,version=?,updated=? WHERE project=? AND kind=? AND id=? AND version=?',
      )
      .run(JSON.stringify(next), next.version, next.updatedAt, project, kind, data.id, data.version)
    if (!result.changes) conflict()
    if (kind === 'requirement') this.notifications.update(project, next as EntityMap['requirement'])
    if (kind === 'incident') this.notifications.incident(project, next as EntityMap['incident'])
    return next
  }
  find<K extends Kind>(project: string, kind: K, id: string): EntityMap[K] | undefined {
    const row = this.db
      .prepare('SELECT body FROM records WHERE project=? AND kind=? AND id=?')
      .get(project, kind, id)
    return row ? decode<EntityMap[K]>(row) : undefined
  }
  get<K extends Kind>(project: string, kind: K, id: string, version?: number): EntityMap[K] {
    const record = this.find(project, kind, id)
    if (!record) notFound()
    if (version !== undefined && version !== record.version) conflict()
    return record
  }
  list<K extends Kind>(project: string, kind: K, filter: Filters = {}): EntityMap[K][] {
    const values: SQLInputValue[] = [project, kind]
    let sql = 'SELECT body FROM records WHERE project=? AND kind=?'
    for (const field of ['requirement', 'resource', 'status'] as const)
      if (filter[field] !== undefined) {
        sql += ' AND ' + field + '=?'
        values.push(filter[field])
      }
    const rows = this.db
      .prepare(sql + ' ORDER BY updated DESC,rowid DESC LIMIT ? OFFSET ?')
      .all(...values, filter.limit ?? -1, filter.offset ?? 0)
    return rows.map(decode<EntityMap[K]>)
  }
  count(project: string, kind: Kind, status?: string): number {
    return Number(
      this.db
        .prepare(
          'SELECT COUNT(*) n FROM records WHERE project=? AND kind=?' +
            (status ? ' AND status=?' : ''),
        )
        .get(project, kind, ...(status ? [status] : []))?.n,
    )
  }
  event(project: string, actor: Actor, details: EventInput): AuditEvent {
    this.checkWrite()
    const at = this.now()
    const identity = { id: actor.id, name: actor.name }
    const insert = this.db
      .prepare(
        'INSERT INTO audit(project,actor,type,subject,requirement,note,at) VALUES(?,?,?,?,?,?,?)',
      )
      .run(
        project,
        JSON.stringify(identity),
        details.type,
        details.subject,
        details.requirement ?? null,
        details.note,
        at,
      )
    const event = { ...details, actor: identity, at, project, seq: Number(insert.lastInsertRowid) }
    this.onEvent?.(event)
    return event
  }
  history(
    project: string,
    options: { requirement?: string; before?: number; limit?: number; query?: string } = {},
  ): AuditEvent[] {
    const values: SQLInputValue[] = [project, options.before ?? Number.MAX_SAFE_INTEGER]
    let sql = 'SELECT ' + auditFields + ' FROM audit WHERE project=? AND seq<?'
    if (options.requirement) {
      sql += ' AND requirement=?'
      values.push(options.requirement)
    }
    if (options.query) {
      sql += " AND instr(lower(actor||' '||subject||' '||type||' '||note),lower(?))>0"
      values.push(options.query)
    }
    return this.db
      .prepare(sql + ' ORDER BY seq DESC LIMIT ?')
      .all(...values, options.limit ?? 100)
      .map(auditEntry)
  }
}
