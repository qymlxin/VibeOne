import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  unlinkSync,
  symlinkSync,
  linkSync,
  readdirSync,
  renameSync,
  lstatSync,
  appendFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../apps/server/store.ts'
import { claimJob, safeReason } from '../scripts/claim-storage.ts'

const filename = 'delivery.sqlite'
const id = 'orders-20281220'
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-claim-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const volume = (path: string) => {
    const dir = join(root, path)
    mkdirSync(dir)
    return dir
  }
  const source = volume('data'),
    archive = volume('archive'),
    target = volume('target'),
    memory = volume('memory'),
    scratch = volume('scratch')
  const data = join(source, filename)
  const store = new Store(data)
  store.atomic(() =>
    store.event(
      'PRIVATE',
      { id: 'owner', name: 'Employee' },
      { type: 'requirement.create', subject: 'PRIVATE-1', note: 'Secret message' },
    ),
  )
  store.close()
  const pair = (prefix: string) => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const sign = join(root, prefix + '.pem'),
      verify = join(root, prefix + '.pub')
    writeFileSync(sign, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o440 })
    writeFileSync(verify, publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o440 })
    return { sign, verify }
  }
  const { sign, verify } = pair('original')
  const base = { source, archive, target, memory, scratch }
  const backup = () => claimJob({ ...base, key: sign }, ['backup', id])
  const read = (action: string, sha: string, key = verify) =>
    claimJob({ ...base, key, source: join(root, 'unmounted') }, [action, id, sha])
  const clean = () => {
    assert.deepEqual(readdirSync(memory), [])
    assert.deepEqual(readdirSync(scratch), [])
  }
  return {
    backup,
    read,
    root,
    data,
    verify,
    sign,
    pair,
    base,
    clean,
    dir: join(archive, 'snapshot-' + id),
  }
}
test('signed copy, public verification and rehearsal leave only an independently restored database', async (t) => {
  const { data, base, backup, read, dir, clean } = setup(t)
  const source = readFileSync(data)
  const snapshot = await backup()
  assert.equal(snapshot.action, 'backup')
  assert.equal(snapshot.signed, true)
  assert.ok(snapshot.sha256)
  const sha = snapshot.sha256
  const copy = join(dir, filename)
  const saved = readFileSync(copy)
  assert.deepEqual(readdirSync(dir).sort(), [filename, 'manifest.json', 'manifest.sig'])
  assert.equal(lstatSync(copy).mode & 0o077, 0)
  const verified = await read('verify', sha)
  const drill = await read('drill', sha)
  assert.ok('pinned' in verified && verified.pinned)
  assert.ok('recovered' in drill && drill.recovered && drill.recovered.lastEvent === 2)
  assert.deepEqual(readdirSync(base.target), [])
  mkdirSync(join(base.target, 'lost+found'))
  const result = await read('restore', sha)
  assert.ok('recovered' in result)
  assert.deepEqual(result.recovered, drill.recovered)
  assert.doesNotMatch(
    JSON.stringify([snapshot, verified, drill, result]),
    /PRIVATE|Employee|Secret message|vo-claim/,
  )
  assert.deepEqual(readdirSync(base.target).sort(), [filename, 'lost+found'])
  const recovered = join(base.target, filename)
  assert.equal(lstatSync(recovered).nlink, 1)
  const db = new Store(recovered)
  try {
    assert.equal(db.history('PRIVATE')[0]?.type, 'instance.restored')
  } finally {
    db.close()
  }
  const before = readFileSync(recovered)
  await assert.rejects(() => read('restore', sha), /empty claim/)
  await assert.rejects(backup, /EEXIST/)
  assert.deepEqual(readFileSync(recovered), before)
  assert.deepEqual(readFileSync(copy), saved)
  assert.deepEqual(readFileSync(data), source)
  clean()
})

test('repeated Jobs never overwrite an occupied claim or trust an ambiguous recovery point', async (t) => {
  const { base, backup, read, dir, pair, clean } = setup(t)
  const attempts = await Promise.allSettled([backup(), backup()])
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1)
  const ok = attempts.find((x) => x.status === 'fulfilled')!
  const sha = ok.value.sha256!
  assert.match(sha, /^[0-9a-f]{64}$/)
  const other = pair('other')
  for (const action of ['verify', 'drill', 'restore']) {
    await assert.rejects(() => read(action, sha, other.verify), /signature/)
    await assert.rejects(() => read(action, 'e'.repeat(64)), /checksum/)
  }
  assert.deepEqual(readdirSync(base.target), [])
  const existing = join(base.target, '.vibeone-staging')
  mkdirSync(existing)
  await assert.rejects(() => read('restore', sha), /empty claim/)
  assert.deepEqual(readdirSync(existing), [])
  writeFileSync(join(existing, 'interrupted'), 'preserve')
  await assert.rejects(() => read('restore', sha), /empty claim/)
  assert.equal(readFileSync(join(existing, 'interrupted'), 'utf8'), 'preserve')
  rmSync(existing, { recursive: true })
  const results = await Promise.allSettled([read('restore', sha), read('restore', sha)])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.deepEqual(readdirSync(base.target), [filename])
  appendFileSync(join(dir, filename), 'tamper')
  await assert.rejects(() => read('drill', sha), /checksum/)
  unlinkSync(join(dir, 'manifest.sig'))
  await assert.rejects(() => read('verify', sha), /signature/)
  clean()
})

test('restore reserves the claim before asynchronous snapshot reads', async (t) => {
  const { base, backup, read, clean } = setup(t)
  const sha = (await backup()).sha256!
  const staging = join(base.target, '.vibeone-staging')
  const first = read('restore', sha)
  const reservation = lstatSync(staging, { throwIfNoEntry: false })
  const results = await Promise.allSettled([first, read('restore', sha)])
  assert.ok(reservation && reservation.isDirectory())
  assert.equal(reservation.mode & 0o777, 0o700)
  assert.equal(results[0].status, 'fulfilled')
  assert.equal(results[1].status, 'rejected')
  assert.match(results[1].reason.message, /empty claim/)
  assert.deepEqual(readdirSync(base.target), [filename])
  assert.equal(lstatSync(join(base.target, filename)).nlink, 1)
  clean()
})

test('a rejected snapshot releases only its own empty reservation', async (t) => {
  const { base, backup, read, clean } = setup(t)
  await backup()
  const staging = join(base.target, '.vibeone-staging')
  await assert.rejects(read('restore', '0'.repeat(64)), /checksum/)
  assert.deepEqual(readdirSync(base.target), [])
  const rejected = assert.rejects(read('restore', '0'.repeat(64)), /checksum/)
  writeFileSync(join(staging, 'interrupted'), 'preserve')
  await rejected
  assert.equal(readFileSync(join(staging, 'interrupted'), 'utf8'), 'preserve')
  clean()
})

test('a failed restore never cleans up a replacement directory', async (t) => {
  const { base, backup, read, clean } = setup(t)
  await backup()
  const staging = join(base.target, '.vibeone-staging')
  const rejected = assert.rejects(read('restore', '0'.repeat(64)), /checksum/)
  renameSync(staging, join(base.target, 'original'))
  mkdirSync(staging)
  await rejected
  assert.deepEqual(readdirSync(staging), [])
  clean()
})

test('a live writer, journal, link, wrong mount or unsafe projection blocks backup', async (t) => {
  const { root, data, base, sign, backup, clean } = setup(t)
  const live = new Store(data)
  try {
    await assert.rejects(backup, /Journal present/)
  } finally {
    live.close()
  }
  for (const ext of ['-wal', '-shm', '-journal']) {
    writeFileSync(data + ext, 'held')
    await assert.rejects(backup, /Journal present/)
    assert.equal(readFileSync(data + ext, 'utf8'), 'held')
    unlinkSync(data + ext)
  }
  await assert.rejects(
    () => claimJob({ ...base, archive: base.source, key: sign }, ['backup', id]),
    /separate/,
  )
  const extra = join(root, 'extra')
  linkSync(data, extra)
  await assert.rejects(backup, /single regular/)
  unlinkSync(extra)
  symlinkSync(sign, extra)
  await assert.rejects(() => claimJob({ ...base, key: extra }, ['backup', id]))
  unlinkSync(extra)
  linkSync(sign, extra)
  await assert.rejects(backup, /key projection/)
  unlinkSync(extra)
  const large = join(root, 'oversize')
  writeFileSync(large, 'a'.repeat(4097))
  await assert.rejects(() => claimJob({ ...base, key: large }, ['backup', id]), /key projection/)
  assert.deepEqual(readdirSync(base.archive), [])
  clean()
})
test('rejects paths, missing proofs and extra arguments without logging caller input', async (t) => {
  const { base, verify, clean } = setup(t)
  for (const args of [
    [],
    ['backup'],
    ['backup', '../PRIVATE'],
    ['backup', 'PRIVATE'],
    ['backup', 'ok', 'extra'],
    ['drill', 'orders'],
    ['verify', 'ok', 'a'.repeat(63)],
    ['other', 'ok', 'a'.repeat(64)],
  ]) {
    await assert.rejects(
      () => claimJob({ ...base, key: verify }, args),
      (e) => /^Invalid action/.test(safeReason(e)) && !safeReason(e).includes('PRIVATE'),
    )
  }
  assert.doesNotMatch(safeReason(new Error('Secret path /private')), /Secret|private/)
  clean()
})
