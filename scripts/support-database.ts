import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { inspect, sameFile, unchanged } from './support-files.ts'
import { databaseReport, supportedSchema, type DatabaseReport } from './support-report.ts'

type Mode = 'standalone' | 'wal'

// This statement only returns integer aggregates. Restrict JSON lookups to the applicable states.
const counts = `
SELECT
  count(*) FILTER (WHERE kind='intake' AND status='pending') pendingIntake,
  count(*) FILTER (WHERE kind='run' AND status='queued') queuedRuns,
  count(*) FILTER (WHERE kind='run' AND status='queued' AND updated<=?) queuedAtLeast15m,
  count(*) FILTER (WHERE kind='run' AND status IN ('running','cancelling')) activeRuns,
  count(*) FILTER (WHERE kind='run' AND status IN ('running','cancelling') AND NOT EXISTS
    (SELECT 1 FROM leases WHERE leases.project=r.project AND run=r.id AND expires>?)) runsWithoutLease,
  count(*) FILTER (WHERE kind='run' AND status='failed') failedRuns,
  count(*) FILTER (WHERE kind='run' AND status='interrupted') interruptedRuns,
  count(*) FILTER (WHERE kind='run' AND status='interrupted'
    AND json_extract(body,'$.error')='restored') restoredRuns,
  count(*) FILTER (WHERE kind='incident' AND status IN ('open','acknowledged')) openIncidents,
  count(*) FILTER (WHERE kind='incident' AND status IN ('open','acknowledged')
    AND json_extract(body,'$.severity')='critical') criticalOpenIncidents,
  count(*) FILTER (WHERE kind='delivery' AND status IN ('queued','sending')) pendingDeliveries,
  count(*) FILTER (WHERE kind='delivery' AND status='failed') failedDeliveries,
  count(*) FILTER (WHERE kind='delivery' AND status='failed'
    AND json_extract(body,'$.message')='restored_hold') heldDeliveries,
  count(*) FILTER (WHERE kind='feedback' AND status='unknown') unknownFeedback,
  count(*) FILTER (WHERE kind='monitor' AND json_extract(body,'$.hold') IS 1) pausedMonitors,
  count(*) FILTER (WHERE kind='requirement' AND status IN ('release','observation')
    AND json_extract(body,'$.releases[#-1].attempts[#-1].state')
      IN ('pending','sending','waiting','uncertain')) unsettledDeployments,
  count(*) FILTER (WHERE kind='requirement' AND status IN ('release','observation')
    AND json_extract(body,'$.releases[#-1].attempts[#-1].state')='uncertain') uncertainDeployments
FROM records r INDEXED BY by_state
WHERE kind IN ('intake','run','incident','delivery','feedback','monitor','requirement')`

function summarize(db: DatabaseSync, mode: Mode, now: number): DatabaseReport {
  const schema = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (schema !== supportedSchema) return { state: 'unsupported', schema }
  const tables = db
    .prepare(
      "SELECT count(*) n FROM pragma_table_list WHERE schema='main' AND type='table' AND name IN ('audit','records','leases')",
    )
    .get()
  if (tables?.n !== 3) return { state: 'unreadable' }
  const threshold = new Date(now - 15 * 60_000).toISOString()
  const { restoredRuns, pausedMonitors, heldDeliveries, ...work } = db
    .prepare(counts)
    .get(threshold, now)!
  const { events, markers, age } = db
    .prepare(
      `
    SELECT count(*) events,count(*) FILTER (WHERE type='instance.restored') markers,
      (SELECT ?-unixepoch(at) FROM audit ORDER BY seq DESC LIMIT 1) age
    FROM audit`,
    )
    .get(Math.floor(now / 1000))!
  let latest = 'invalid'
  if (events === 0) latest = 'none'
  else if (typeof age === 'number') {
    if (age < -300) latest = 'future'
    else if (age <= 86400) latest = 'within24h'
    else latest = age <= 7 * 86400 ? 'within7d' : 'older'
  }
  return databaseReport.parse({
    state: 'ready',
    schema,
    mode,
    audit: { events, latest },
    work,
    recovery: { markers, interruptedRuns: restoredRuns, pausedMonitors, heldDeliveries },
  })
}

function query(path: string, mode: Mode, now: number): DatabaseReport {
  const url = pathToFileURL(path)
  url.search = 'mode=ro&readonly_shm=1'
  if (mode === 'standalone') url.searchParams.set('immutable', '1')
  try {
    const db = new DatabaseSync(url.href, { readOnly: true, allowExtension: false })
    try {
      // Process-local SQLite memory cap. The worker never opens a second database.
      db.exec(`PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=250;
        PRAGMA temp_store=MEMORY; PRAGMA hard_heap_limit=134217728; BEGIN`)
      return summarize(db, mode, now)
    } finally {
      // Closing the read transaction also releases its WAL read lock.
      db.close()
    }
  } catch (error) {
    const code = Number((error as { errcode?: number }).errcode) & 255
    if (code === 5 || code === 6) return { state: 'busy' }
    if (code === 7 || code === 18) return { state: 'limited' }
    return { state: 'unreadable' }
  }
}

// Call only from the isolated probe. A shared connection in the service process
// could reuse writable WAL coordination memory even on a read-only connection.
export function readDatabase(directory: string, now: number): DatabaseReport {
  const data = join(directory, 'data')
  const folder = inspect(data, 'directory')
  if (!folder.info) return { state: folder.state }
  const path = join(data, 'delivery.sqlite')
  const main = inspect(path)
  const journal = inspect(path + '-journal')
  const wal = inspect(path + '-wal')
  const shm = inspect(path + '-shm')
  const files = [main, journal, wal, shm]
  if (files.some((f) => f.state === 'unsafe')) return { state: 'unsafe' }
  if (files.some((f) => f.state === 'unreadable')) return { state: 'unreadable' }
  if (journal.info || !!wal.info !== !!shm.info) return { state: 'incomplete' }
  // A checkpoint can leave an empty WAL, but a partially written header is not a usable pair.
  if (
    wal.info &&
    shm.info &&
    (!main.info?.size || !shm.info.size || (wal.info.size > 0n && wal.info.size < 32n))
  )
    return { state: 'incomplete' }
  if (!main.info) return { state: 'missing' }
  if (!main.info.size) return { state: 'empty' }
  const mode = wal.info ? 'wal' : 'standalone'
  const result = query(path, mode, now)
  if (
    !sameFile(folder.info, inspect(data, 'directory').info) ||
    inspect(path + '-journal').state !== 'missing'
  )
    return { state: 'changed' }
  const current = inspect(path)
  const newWal = inspect(path + '-wal')
  const newShm = inspect(path + '-shm')
  if (wal.info && shm.info) {
    if (
      !sameFile(main.info, current.info) ||
      !sameFile(wal.info, newWal.info) ||
      !sameFile(shm.info, newShm.info)
    )
      return { state: 'changed' }
  } else if (
    !unchanged(main.info, current.info) ||
    newWal.state !== 'missing' ||
    newShm.state !== 'missing'
  ) {
    return { state: 'changed' }
  }
  return result
}
