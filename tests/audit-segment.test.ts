import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import {
  mkdtempSync,
  appendFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  chmodSync,
  readFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { collectSegment, verifySegment } from '../scripts/audit-segment.ts'
import { exportAudit } from '../apps/server/audit-export.ts'
import { createServer } from '../apps/server/server.ts'
import { fixture, loopback, testKey } from './fixtures.ts'

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-audit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { store, config } = fixture(t, { auditKey: 'READ_ONLY' })
  const keyFile = join(root, 'key')
  writeFileSync(keyFile, testKey('READ_ONLY') + '\n', { mode: 0o600 })
  function append(n: number) {
    store.atomic(() => {
      for (let i = 0; i < n; i++)
        store.event(
          'ONE',
          { id: 'admin', name: 'PrivateName' },
          {
            subject: 'ONE-' + i,
            type: 'comment.add',
            requirement: 'ONE-40',
            note: 'Confidential comments',
          },
        )
    })
  }
  const server = await createServer({ store, config, origin: 'http://127.0.0.1' })
  t.after(() => server.close())
  const origin = await loopback(t, async (req, res) => {
    const out = await server.inject({
      url: req.url!,
      headers: { authorization: req.headers.authorization!, host: '127.0.0.1' },
    })
    res.writeHead(out.statusCode, { 'content-type': 'application/json' })
    res.end(out.body)
  })
  const base = { origin, keyFile, project: 'ONE', to: join(root, 'one') }
  return { root, store, append, base }
}
test('collector and CLI verify segments, resume a frozen range through concurrent appends and advance once complete', async (t) => {
  const { base, root, append } = await setup(t)
  append(1050)
  const first = await collectSegment({ ...base, batches: 1 })
  assert.equal(first.more, true)
  assert.equal(first.events, 500)
  assert.deepEqual(verifySegment(base.to, first.checkpoint), first)
  const bytes = readFileSync(join(base.to, 'events.jsonl'), 'utf8')
  assert.equal(bytes.trim().split('\n').length, 500)
  assert.doesNotMatch(bytes, /Confidential|PrivateName|READ_ONLY/)
  append(42)
  const two = join(root, 'two')
  const second = await collectSegment({ ...base, to: two, resume: base.to, pin: first.checkpoint })
  assert.equal(second.previous, first.checkpoint)
  assert.equal(second.through, first.through)
  assert.equal(second.events, 550)
  assert.equal(second.more, false)
  const three = join(root, 'three')
  const cmd = async (...args: string[]) => {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ['--experimental-strip-types', 'scripts/audit.ts', ...args],
      { env: { ...process.env, NODE_NO_WARNINGS: '1' }, timeout: 15000 },
    )
    assert.equal(stderr, '')
    return JSON.parse(stdout)
  }
  const third = await cmd(
    'collect',
    '--origin',
    base.origin,
    '--project',
    'ONE',
    '--key-file',
    base.keyFile,
    '--resume',
    two,
    '--checkpoint-sha256',
    second.checkpoint,
    '--to',
    three,
  )
  assert.equal(third.events, 42)
  assert.equal(third.after, second.cursor)
  assert.deepEqual(
    third,
    await cmd('verify', '--from', three, '--checkpoint-sha256', third.checkpoint),
  )
  const unchanged = await collectSegment({ ...base, to: join(root, 'four'), resume: three })
  assert.equal(unchanged.events, 0)
  assert.equal(unchanged.cursor, third.cursor)
  await assert.rejects(collectSegment(base), /new directory/)
})
test('collector fails closed on a wrong project, wrong origin, invalid credentials, tampered files and missing history', async (t) => {
  const { base, root, append, store } = await setup(t)
  append(7)
  const first = await collectSegment(base)
  const next = { ...base, to: join(root, 'next'), resume: base.to }
  for (const origin of [
    'http://one.example',
    'https://evil@site.example',
    'https://api.example/api',
    'https://api.example?broken',
    'https://other.example',
  ])
    await assert.rejects(collectSegment({ ...next, origin }))
  await assert.rejects(collectSegment({ ...next, project: 'TWO' }), /different/)
  await assert.rejects(collectSegment({ ...next, pin: '0'.repeat(64) }), /digest/)
  store.db.exec("UPDATE audit SET type='probe.failed' WHERE seq=7")
  await assert.rejects(collectSegment(next), /Checkpoint rejected/)
  writeFileSync(base.keyFile, testKey('USER_ADMIN'))
  await assert.rejects(collectSegment(next), /401/)
  if (process.platform !== 'win32') {
    chmodSync(base.keyFile, 0o644)
    await assert.rejects(collectSegment(next), /owner-only/)
  }
  appendFileSync(join(base.to, 'events.jsonl'), '{}\n')
  await assert.rejects(collectSegment({ ...next, pin: first.checkpoint }), /checksum/)
  assert.equal(existsSync(next.to), false)
})
test('untrusted upstream data never becomes a valid local checkpoint', async (t) => {
  const { base, append, store } = await setup(t)
  append(2)
  const valid = exportAudit(store, 'ONE', {})
  for (const bad of [
    { ...valid, project: 'TWO' },
    { ...valid, cursor: '0' },
    { ...valid, more: true },
    { ...valid, prior: true },
    { ...valid, events: valid.events.toReversed() },
    { ...valid, events: valid.events.map((e) => ({ ...e, subject: 'changed' })) },
    { ...valid, events: valid.events.map((e) => ({ ...e, source: '/vibeone/projects/TWO' })) },
    {
      ...valid,
      events: valid.events.map((e) => ({ ...e, data: { ...e.data, note: 'not expected' } })),
    },
  ])
    await assert.rejects(collectSegment(base, async () => Response.json(bad)))
  assert.equal(existsSync(base.to), false)
})
