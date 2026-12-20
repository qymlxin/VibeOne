import { DatabaseSync } from 'node:sqlite'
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
