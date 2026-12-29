import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { Store } from '../apps/server/store.ts'
import { checkSnapshot, restore, snapshot } from '../apps/server/recovery.ts'

const file = 'delivery.sqlite'
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-backup-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const data = join(root, 'data'),
    archive = join(root, 'archive'),
    scratch = join(root, 'scratch')
  mkdirSync(scratch)
  const store = new Store(join(data, file))
  store.atomic(() =>
    store.event(
      'PRIVATE',
      { id: 'owner', name: 'Employee' },
      { type: 'instance.restored', subject: 'PRIVATE', note: 'Confidential' },
    ),
  )
  store.close()
  function pair(name: string) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const signKey = join(root, name + '.pem'),
      verifyKey = join(root, name + '.pub')
    writeFileSync(signKey, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
    writeFileSync(verifyKey, publicKey.export({ type: 'spki', format: 'pem' }))
    return { signKey, verifyKey }
  }
  return { root, data, archive, scratch, pair, ...pair('one') }
}
test('signature and pinned checksum protect the exact snapshot and drill leaves only the original files', async (t) => {
  const { root, data, archive, scratch, pair, signKey, verifyKey } = setup(t)
  const meta = await snapshot(data, archive, { signKey })
  const signature = join(archive, 'manifest.sig')
  assert.equal(readFileSync(signature).length, 64)
  const database = readFileSync(join(archive, file))
  const other = pair('two')
  const copy = join(root, 'restore')
  await assert.rejects(restore(archive, copy), /signature/)
  await assert.rejects(restore(archive, copy, other), /signature/)
  await assert.rejects(restore(archive, copy, { verifyKey: signKey }), /public PEM/)
  await assert.rejects(restore(archive, copy, { verifyKey, sha256: '0'.repeat(64) }), /checksum/)
  const trust = { verifyKey, sha256: meta.sha256, scratch }
  const verify = await checkSnapshot(archive, 'verify', trust)
  assert.equal(verify.signed, true)
  assert.equal(verify.pinned, true)
  assert.equal(verify.bytes, database.length)
  assert.equal(verify.recovered, undefined)
  const trial = await checkSnapshot(archive, 'drill', trust)
  assert.equal(trial.recovered!.lastEvent, meta.lastEvent + 1)
  assert.doesNotMatch(JSON.stringify(trial), /PRIVATE|Confidential/)
  assert.deepEqual(await restore(archive, copy, trust), trial.recovered)
  assert.deepEqual(readFileSync(join(archive, file)), database)
  assert.deepEqual(readdirSync(scratch), [])
  appendFileSync(join(archive, 'manifest.json'), '\n')
  await assert.rejects(checkSnapshot(archive, 'drill', trust), /signature/)
  unlinkSync(signature)
  await assert.rejects(checkSnapshot(archive, 'verify', trust), /signature/)
  assert.deepEqual(readdirSync(scratch), [])
})
test('legacy v1 imports detect missing signatures, metadata mismatch, links and unexpected files before migration', async (t) => {
  const { archive, data, root, verifyKey, scratch } = setup(t)
  const meta = await snapshot(data, archive)
  const manifest = join(archive, 'manifest.json')
  const check = () => checkSnapshot(archive, 'verify', { scratch })
  assert.equal((await check()).signed, false)
  await assert.rejects(restore(archive, join(archive, 'out')), /outside/)
  await assert.rejects(checkSnapshot(archive, 'drill', { scratch: archive }), /outside/)
  await assert.rejects(checkSnapshot(archive, 'verify', { verifyKey }), /signature/)
  const sidecar = join(archive, file + '-wal')
  writeFileSync(sidecar, 'ignored?')
  await assert.rejects(check(), /Unexpected file/)
  unlinkSync(sidecar)
  const hardlink = join(root, 'linked')
  linkSync(join(archive, file), hardlink)
  await assert.rejects(check(), /checksum/)
  unlinkSync(hardlink)
  const saved = join(root, 'saved')
  writeFileSync(saved, readFileSync(manifest))
  unlinkSync(manifest)
  symlinkSync(saved, manifest)
  await assert.rejects(check())
  unlinkSync(manifest)
  writeFileSync(manifest, JSON.stringify({ ...meta, schema: meta.schema + 1 }))
  await assert.rejects(check(), /metadata/)
  writeFileSync(manifest, 'x'.repeat(16385))
  await assert.rejects(check(), /bounded/)
  assert.deepEqual(readdirSync(scratch), [])
})
test('private key permissions and foreign key violations block publishing', async (t) => {
  const { archive, data, signKey } = setup(t)
  if (process.platform !== 'win32') {
    chmodSync(signKey, 0o644)
    await assert.rejects(snapshot(data, archive, { signKey }), /owner-only/)
  }
  const db = new DatabaseSync(join(data, file))
  db.exec(
    'PRAGMA foreign_keys=OFF; CREATE TABLE child(id INTEGER REFERENCES audit(seq)); INSERT INTO child VALUES(101)',
  )
  db.close()
  await assert.rejects(snapshot(data, archive), /foreign key/)
  assert.ok(!readdirSync(archive).includes('manifest.json'))
})
test('CLI rejects ambiguous commands and does not print manifest data or paths on failure', async (t) => {
  const { archive, data, signKey, verifyKey, scratch } = setup(t)
  await snapshot(data, archive, { signKey })
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/snapshot.ts', ...args, '--from', archive],
      { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } },
    )
  const options = ['--verify-key', verifyKey, '--scratch', scratch]
  const ok = run('drill', ...options)
  assert.equal(ok.status, 0)
  assert.equal(JSON.parse(ok.stdout).signed, true)
  for (const args of [
    ['drill', 'extra'],
    ['drill', '--to', data],
    ['verify', '--from', data],
    ['restore', '--scratch', scratch, '--to', data],
    ['verify', '--sign-key', signKey],
  ]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Invalid snapshot arguments/)
  }
  unlinkSync(join(archive, 'manifest.sig'))
  writeFileSync(join(archive, 'manifest.json'), JSON.stringify({ Confidential: true }))
  const result = run('verify')
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stderr, /Confidential|PRIVATE|vo-backup-/)
  assert.equal(result.stdout, '')
  assert.deepEqual(readdirSync(scratch), [])
})

test('a newer schema is refused before switching journal modes or changing file permissions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-future-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, file)
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA user_version=9999; CREATE TABLE untouched(id TEXT)')
  db.close()
  chmodSync(path, 0o640)
  const saved = readFileSync(path)
  for (let n = 0; n < 3; n++) assert.throws(() => new Store(path), /newer/)
  assert.deepEqual(readFileSync(path), saved)
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o640)
  assert.deepEqual(readdirSync(root), [file])
})
