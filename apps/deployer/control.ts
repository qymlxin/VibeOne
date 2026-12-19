import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Journal, type Entry } from './journal.ts'
import type { Destination } from './settings.ts'
import type { HostDestination } from './runtime/profile.ts'
function print(entry?: Entry) {
  if (!entry) {
    console.info('No unfinished attempt')
    return
  }
  const { attempt, release, requirement, action, artifact } = entry.job
  console.info(
    JSON.stringify(
      {
        attempt,
        release,
        requirement,
        action,
        artifact,
        state: entry.state,
        updatedAt: entry.updatedAt,
        report: entry.report,
      },
      null,
      2,
    ),
  )
}

// Hold a separate, automatically released SQLite writer lock across serve or recovery.
export function acquireLease(path: string) {
  const lease = new DatabaseSync(path)
  try {
    lease.exec('BEGIN IMMEDIATE')
    return lease
  } catch (error) {
    lease.close()
    throw error
  }
}
export async function control({
  root,
  spec,
  command,
  attempt,
  verified,
  listen,
  recover,
}: {
  root: string
  spec: Destination | HostDestination
  command: string
  attempt?: string
  verified: boolean
  listen: (journal: Journal) => Promise<{ close: () => Promise<void> }>
  recover: (
    journal: Journal,
    attempt: string,
    signal: AbortSignal,
    verified: boolean,
  ) => Promise<Entry>
}) {
  const data = join(root, 'data'),
    db = join(data, 'attempts.sqlite')
  if (command !== 'serve' && !existsSync(db)) throw Error('Missing journal')
  mkdirSync(data, { mode: 0o700, recursive: true })
  const lease = command === 'status' ? undefined : acquireLease(join(data, 'receiver.lock.sqlite'))
  try {
    const journal = new Journal(db, spec)
    try {
      if (command === 'status') {
        const row = attempt ? journal.get(attempt) : journal.active()
        if (attempt && !row) throw Error('Unknown attempt')
        print(row)
        return
      }
      if (command === 'recover') {
        const result = await recover(journal, attempt!, new AbortController().signal, verified)
        print(result)
        if (result.state !== 'settled') process.exitCode = 1
        return
      }
      const service = await listen(journal)
      console.info('Deployment receiver · http://127.0.0.1:' + spec.port + '/deploy')
      const held = journal.active()
      if (held)
        console.warn(
          'Review unfinished attempt before accepting more changes',
          held.job.attempt,
          held.state,
        )
      await new Promise<void>((done) => {
        const close = () => {
          process.off('SIGINT', close)
          process.off('SIGTERM', close)
          done()
        }
        process.once('SIGINT', close)
        process.once('SIGTERM', close)
      })
      await service.close()
    } finally {
      journal.close()
    }
  } finally {
    lease?.close()
  }
}
