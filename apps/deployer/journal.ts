import { DatabaseSync } from 'node:sqlite'
import type { Deployment, deploymentReceipt } from '../../packages/plugin-sdk/src/delivery.ts'
import { artifactDigest, validDigest } from '../../packages/contracts/images.ts'
import { matchesRuntime, type RuntimeTarget } from '../../packages/plugin-sdk/src/runtime.ts'
import type { Destination } from './settings.ts'

export type Change = {
  generation: number
  resourceVersion: string
  previous: string
  next: string
}
type RuntimeSpec = Pick<Destination, 'project' | 'environment' | 'workspace'> & {
  runtime: RuntimeTarget
}
type Restoration = { approval: string; uid: number; at: string }
type ContainerIntent =
  | { phase: 'preparing' }
  | { phase: 'staged'; identity: string; reviews?: Restoration[] }
  | { phase: 'starting'; identity: string }
type ComposeIntent =
  | { phase: 'preparing' }
  | { phase: 'replacing'; baseline: string }
  | { phase: 'submitting'; baseline: string; override: string }
export type HostChange = {
  previous: string
  next: string
  identity: string
  container?: ContainerIntent
  compose?: ComposeIntent
}
export interface Entry {
  job: Deployment
  at: string
  updatedAt: string
  state: 'accepted' | 'applying' | 'uncertain' | 'receipt' | 'settled'
  change?: Change
  host?: HostChange
  appliedIdentity?: string
  report?: ReturnType<typeof deploymentReceipt>
}
export class Conflict extends Error {}
type Row = { body: string }
function parse(row?: Row): Entry | undefined {
  return row && JSON.parse(row.body)
}
// One dedicated journal per destination. Never store credentials, raw objects or request headers.
export class Journal {
  readonly db: DatabaseSync
  private readonly runtime?: RuntimeTarget
  constructor(path: string, spec: Destination | RuntimeSpec) {
    this.runtime = 'runtime' in spec ? spec.runtime : undefined
    const db = new DatabaseSync(path)
    this.db = db
    try {
      db.exec(`PRAGMA busy_timeout=5000;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1), target TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts(
         attempt TEXT PRIMARY KEY, release TEXT NOT NULL, action TEXT NOT NULL, state TEXT NOT NULL, body TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS single_deploy ON attempts(release) WHERE action='deploy';
        CREATE UNIQUE INDEX IF NOT EXISTS one_active ON attempts((1)) WHERE state<>'settled';`)
      const { project, environment, workspace } = spec
      const target = JSON.stringify(
        'runtime' in spec
          ? { project, environment, runtime: spec.runtime, workspace }
          : { project, environment, image: spec.image, kubernetes: spec.kubernetes, workspace },
      )
      db.prepare('INSERT OR IGNORE INTO binding VALUES(1,?)').run(target)
      if (db.prepare('SELECT target FROM binding WHERE id=1').get()?.target !== target)
        throw Error('Journal belongs to a different destination')
    } catch (error) {
      db.close()
      throw error
    }
  }
  close() {
    this.db.close()
  }
  get(attempt: string) {
    return parse(
      this.db.prepare('SELECT body FROM attempts WHERE attempt=?').get(attempt) as Row | undefined,
    )
  }
  deployed(release: string) {
    return parse(
      this.db
        .prepare("SELECT body FROM attempts WHERE release=? AND action='deploy'")
        .get(release) as Row | undefined,
    )
  }
  active() {
    return parse(
      this.db.prepare("SELECT body FROM attempts WHERE state<>'settled'").get() as Row | undefined,
    )
  }
  reserve(job: Deployment) {
    if (!matchesRuntime(job.runtime, this.runtime) || (job.runtime && job.image))
      throw new Conflict('Invalid runtime binding')
    const db = this.db
    db.exec('BEGIN IMMEDIATE')
    try {
      const prior = this.get(job.attempt)
      if (prior) {
        if (JSON.stringify(prior.job) !== JSON.stringify(job)) throw new Conflict('Attempt changed')
        db.exec('COMMIT')
        return { entry: prior, fresh: false }
      }
      if (this.active()) throw new Conflict('Destination busy')
      const previous = this.deployed(job.release)
      if (job.action === 'deploy' && previous) throw new Conflict('Release already attempted')
      const target = job.image ?? job.runtime
      const selected = target && artifactDigest(job.artifact, target.package)
      const fallback = target && artifactDigest(job.fallback, target.package)
      if (!selected || !fallback || (job.action === 'deploy' && selected === fallback))
        throw new Conflict('Invalid pinned image')
      if (
        job.action === 'rollback' &&
        (!previous ||
          previous.state !== 'settled' ||
          previous.job.requirement !== job.requirement ||
          previous.job.fallback !== job.artifact ||
          job.fallback !== job.artifact)
      )
        throw new Conflict('Rollback does not match this deployment')
      const at = new Date().toISOString()
      const entry: Entry = { state: 'accepted', job, at, updatedAt: at }
      db.prepare("INSERT INTO attempts VALUES (?,?,?,'accepted',?)").run(
        job.attempt,
        job.release,
        job.action,
        JSON.stringify(entry),
      )
      db.exec('COMMIT')
      return { entry, fresh: true }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  // Compare the entire previous record. A stale observer cannot dispatch or overwrite a result.
  move(
    current: Entry,
    update:
      | { state: 'applying'; change: Change }
      | { state: 'applying'; host: Omit<HostChange, 'container' | 'compose'> }
      | { state: 'uncertain' }
      | { state: 'receipt'; report: NonNullable<Entry['report']>; appliedIdentity?: string }
      | { state: 'settled' },
  ) {
    const allowed: Record<Entry['state'], Entry['state'][]> = {
      accepted: ['applying', 'receipt'],
      applying: ['uncertain', 'receipt'],
      uncertain: ['receipt'],
      receipt: ['settled'],
      settled: [],
    }
    if (update.state === 'applying' && 'host' in update !== !!current.job.runtime)
      throw new Conflict('Invalid change type')
    if (!allowed[current.state].includes(update.state)) throw new Conflict('Invalid transition')
    if (
      update.state === 'receipt' &&
      (update.report.attempt !== current.job.attempt ||
        update.report.artifact !== current.job.artifact ||
        update.report.requirement !== current.job.requirement)
    )
      throw new Conflict('Receipt mismatch')
    const next: Entry = { ...current, ...update, updatedAt: new Date().toISOString() }
    if (update.state === 'applying' && 'host' in update) {
      const kind = current.job.runtime?.kind
      if (kind === 'docker' || kind === 'podman')
        next.host = { ...update.host, container: { phase: 'preparing' } }
      if (kind === 'compose') next.host = { ...update.host, compose: { phase: 'preparing' } }
    }
    return this.save(current, next)
  }
  checkpoint(current: Entry, phase: 'staged' | 'starting', identity: string) {
    const host = current.host
    const previous = host?.container
    if (
      !host ||
      current.state !== 'applying' ||
      !validDigest(identity) ||
      identity === host.identity ||
      (phase === 'staged'
        ? previous?.phase !== 'preparing'
        : previous?.phase !== 'staged' || previous.identity !== identity)
    )
      throw new Conflict('Invalid container checkpoint')
    return this.save(current, {
      ...current,
      host: { ...host, container: { phase, identity } },
      updatedAt: new Date().toISOString(),
    })
  }
  composeCheckpoint(current: Entry, phase: 'replacing' | 'submitting', fingerprint: string) {
    const host = current.host
    const previous = host?.compose
    if (
      !host ||
      current.job.runtime?.kind !== 'compose' ||
      current.state !== 'applying' ||
      !validDigest(fingerprint)
    )
      throw new Conflict('Invalid Compose checkpoint')
    let compose: ComposeIntent
    if (phase === 'replacing' && previous?.phase === 'preparing') {
      compose = { phase, baseline: fingerprint }
    } else if (
      phase === 'submitting' &&
      previous?.phase === 'replacing' &&
      previous.baseline !== fingerprint
    ) {
      compose = { phase, baseline: previous.baseline, override: fingerprint }
    } else throw new Conflict('Compose checkpoint out of order')
    return this.save(current, {
      ...current,
      host: { ...host, compose },
      updatedAt: new Date().toISOString(),
    })
  }
  approveRestoration(current: Entry, approval: string) {
    const host = current.host
    const intent = host?.container
    const uid = process.geteuid?.()
    if (
      !host ||
      intent?.phase !== 'staged' ||
      current.job.action !== 'deploy' ||
      (current.state !== 'applying' && current.state !== 'uncertain') ||
      !validDigest(approval) ||
      uid === undefined ||
      intent.reviews?.some((review) => review.approval === approval)
    )
      throw new Conflict('Invalid restoration approval')
    const at = new Date().toISOString()
    const reviews = [...(intent.reviews ?? []), { approval, uid, at }]
    return this.save(current, {
      ...current,
      state: 'uncertain',
      updatedAt: at,
      host: { ...host, container: { ...intent, reviews } },
    })
  }
  private save(current: Entry, next: Entry) {
    const result = this.db
      .prepare('UPDATE attempts SET state=?,body=? WHERE attempt=? AND body=?')
      .run(next.state, JSON.stringify(next), current.job.attempt, JSON.stringify(current))
    if (result.changes !== 1) throw new Conflict('Attempt changed during reconciliation')
    return next
  }
}
