import { createHash } from 'node:crypto'
import {
  createReadStream,
  constants,
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { Store } from './store.ts'
import { isActive } from '../../packages/contracts/model.ts'

const filename = 'delivery.sqlite'
const manifest = z.strictObject({
  format: z.literal('vibeone.snapshot.v1'),
  createdAt: z.iso.datetime(),
  schema: z.number().int().positive(),
  lastEvent: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})
function fresh(directory: string) {
  const dir = resolve(directory)
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 })
  mkdirSync(dir, { mode: 0o700 })
  return dir
}
async function checksum(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
function inspect(path: string) {
  // Inspect only the new offline copy. Publish it without ephemeral WAL sidecars.
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA query_only=ON')
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw Error('SQLite integrity check failed')
    const schema = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    const lastEvent = Number(db.prepare('SELECT coalesce(max(seq),0) seq FROM audit').get()?.seq)
    return { schema, lastEvent }
  } finally {
    db.close()
  }
}
export async function snapshot(dataDir: string, destination: string) {
  const source = join(dataDir, filename)
  if (!lstatSync(source).isFile()) throw Error('Expected a regular database file')
  const dir = fresh(destination),
    path = join(dir, filename)
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    await backup(db, path)
  } finally {
    db.close()
  }
  chmodSync(path, 0o600)
  const result = manifest.parse({
    format: 'vibeone.snapshot.v1',
    createdAt: new Date().toISOString(),
    ...inspect(path),
    sha256: await checksum(path),
  })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(result, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
  return result
}
function hold(store: Store, lastEvent: number) {
  const actor = { id: 'recovery', name: '恢复工具' }
  const counts = { runs: 0, deliveries: 0, releases: 0, monitors: 0 }
  const projects = store.db
    .prepare('SELECT DISTINCT project FROM records UNION SELECT DISTINCT project FROM audit')
    .all()
  store.db.exec('DELETE FROM leases; DELETE FROM run_context')
  // Restoring an old snapshot must never revive an old login or enrollment code.
  store.db.exec(
    'UPDATE project_members SET credential=NULL,invite=NULL,deadline=NULL,version=version+1 WHERE credential IS NOT NULL OR invite IS NOT NULL',
  )
  for (const row of projects) {
    const project = String(row.project)
    for (const state of ['running', 'cancelling', 'queued']) {
      for (const run of store.list(project, 'run', { status: state })) {
        if (!isActive(run)) continue
        run.finishedAt = store.now()
        run.status = 'interrupted'
        run.error = 'restored'
        if (run.sequence) run.sequence.stopped = '数据库恢复，需要重新核对工作区'
        store.save(project, 'run', run)
        store.event(project, actor, {
          type: 'run.interrupted',
          subject: run.id,
          requirement: run.requirement,
          note: '数据库恢复后已停止',
        })
        counts.runs++
      }
    }
    for (const row of store.list(project, 'monitor')) {
      store.save(project, 'monitor', {
        ...row,
        control: row.control + 1,
        hold: true,
        streak: 0,
        actor: undefined,
        until: undefined,
        reason: undefined,
      })
      store.event(project, actor, {
        type: 'probe.paused',
        subject: row.id,
        note: '恢复备份后暂停定时巡检',
      })
      counts.monitors++
    }
    for (const row of store.list(project, 'feedback', { status: 'sending' })) {
      store.save(project, 'feedback', {
        ...row,
        status: 'unknown',
        reason: '实例从备份恢复，请核对原渠道。',
      })
      store.event(project, actor, {
        type: 'feedback.unknown',
        subject: row.id,
        requirement: row.requirement,
        note: '数据库恢复后暂停',
      })
      counts.deliveries++
    }
    for (const status of ['queued', 'sending']) {
      for (const job of store.list(project, 'delivery', { status })) {
        store.save(project, 'delivery', { ...job, status: 'failed', message: 'restored_hold' })
        counts.deliveries++
      }
    }
    for (const status of ['release', 'observation']) {
      for (const item of store.list(project, 'requirement', { status })) {
        const attempt = item.releases.at(-1)?.attempts.at(-1)
        if (!attempt || !['pending', 'sending', 'waiting'].includes(attempt.state)) continue
        attempt.state = 'uncertain'
        store.save(project, 'requirement', item)
        store.event(project, actor, {
          type: 'release.uncertain',
          subject: attempt.id,
          requirement: item.id,
          note: '恢复后须核对外部发布结果',
        })
        counts.releases++
      }
    }
    store.event(project, actor, {
      type: 'instance.restored',
      subject: project,
      note: '已恢复至审计序号 ' + lastEvent + ' 的快照，待人工核对',
    })
  }
  return counts
}
export async function restore(directory: string, destination: string) {
  const source = join(directory, filename)
  const meta = manifest.parse(JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')))
  if (!lstatSync(source).isFile() || (await checksum(source)) !== meta.sha256)
    throw Error('Snapshot checksum mismatch')
  const dir = fresh(destination),
    staged = join(dir, 'restoring.sqlite')
  copyFileSync(source, staged, constants.COPYFILE_EXCL)
  chmodSync(staged, 0o600)
  if ((await checksum(staged)) !== meta.sha256) throw Error('Snapshot changed while restoring')
  const facts = inspect(staged)
  if (facts.lastEvent !== meta.lastEvent || facts.schema !== meta.schema)
    throw Error('Snapshot metadata mismatch')
  const store = new Store(staged)
  let held: ReturnType<typeof hold>
  try {
    held = store.atomic(() => hold(store, meta.lastEvent))
    if (Number(store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) !== 0)
      throw Error('Failed to checkpoint recovered database')
  } finally {
    store.close()
  }
  const restored = inspect(staged)
  renameSync(staged, join(dir, filename))
  return { ...restored, held }
}
