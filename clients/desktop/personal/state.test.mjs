import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openState } from './state.mjs'

function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-retain-test ')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const db = join(root, 'chat.sqlite')
  const file = join(root, 'desktop-local-data.json')
  writeFileSync(db, 'synthetic', { mode: 0o600 })
  return { root, db, file, load: () => openState(root) }
}
const empty = () => ({ preferences: [], records: [] })
const sample = () => ({
  preferences: [
    ['theme', 'dark'],
    ['rail', 'open'],
    ['widths', 'VO', { navigation: 205 }],
    ['avatars', 'VO', { steward: { shape: 'circle', color: '#3564f5' } }],
  ],
  records: [
    [
      'VO',
      'journal',
      randomUUID(),
      {
        version: 1,
        items: [
          {
            id: randomUUID(),
            updated: 100,
            title: '测试',
            kind: 'table',
            favorite: true,
            body: [['主题'], ['合成数据']],
          },
        ],
      },
    ],
    [
      'P' + '1'.repeat(32),
      'board',
      randomUUID(),
      {
        version: 1,
        items: [
          {
            id: randomUUID(),
            updated: 200,
            title: '合成任务',
            status: 'doing',
            due: '2028-02-29',
            body: '核对',
          },
        ],
      },
    ],
  ],
})

test('only selected settings and local App records survive a normal save', (t) => {
  const { file, load } = setup(t)
  assert.deepEqual(load().data, empty())
  load().save(empty())
  assert.ok(!existsSync(file))
  const data = sample()
  const state = load()
  state.save(data)
  assert.throws(() => state.save(empty()))
  assert.equal(statSync(file).mode & 0o7777, 0o600)
  assert.deepEqual(load().data, data)
  const raw = readFileSync(file, 'utf8')
  assert.ok(!raw.includes('owner'))
  // Disabling a plugin leaves the record alone. Only a committed clear drops it.
  load().save(data)
  assert.equal(readFileSync(file, 'utf8'), raw)
  load().save(empty())
  assert.deepEqual(load().data, empty())
  assert.ok(!readFileSync(file, 'utf8').includes('合成任务'))
})

test('invalid preferences, unknown fields or malformed App data prevent any replacement', (t) => {
  const { file, load } = setup(t)
  load().save(sample())
  const before = readFileSync(file)
  const mutations = [
    (d) => (d.credential = 'private'),
    (d) => d.preferences.push(['vo:apps:VO:owner:sample', 'trusted']),
    (d) => d.preferences.push(['theme', 'light']),
    (d) => d.preferences.push(['accent', 'unknown']),
    (d) => (d.preferences[2][2].details = 100000),
    (d) => (d.preferences[3][2].steward.color = 'other'),
    (d) => (d.records[0][0] = 'remote'),
    (d) => (d.records[0][1] = 'unreviewed'),
    (d) => (d.records[0][2] = 'private'),
    (d) => d.records.push(d.records[0]),
    (d) => (d.records[0][3].items[0].body = [['invalid']]),
    (d) => (d.records[1][3].items[0].owner = 'private'),
    (d) => (d.records[1][3].items[0].due = '2029-02-29'),
    (d) => (d.records[1][3].items[0].body = 'x'.repeat(512 * 1024)),
  ]
  for (const mutate of mutations) {
    const next = sample()
    mutate(next)
    assert.throws(() => load().save(next), /Personal data unavailable/)
    assert.deepEqual(readFileSync(file), before)
  }
})

test('do not overwrite a concurrent change or a damaged or relocated snapshot', (t) => {
  const { root, db, file, load } = setup(t)
  const first = load(),
    stale = load()
  const data = sample()
  first.save(data)
  assert.throws(() => stale.save(sample()))
  const old = load()
  const changed = sample()
  load().save(changed)
  assert.throws(() => old.save(empty()))
  assert.deepEqual(load().data, changed)
  assert.equal(readdirSync(root).length, 2)
  const raw = readFileSync(file, 'utf8')
  writeFileSync(file, raw.replace('合成任务', '损坏'))
  assert.throws(load)
  assert.ok(readFileSync(file, 'utf8').includes('损坏'))
  writeFileSync(file, '{')
  assert.throws(load)
  writeFileSync(file, raw)
  const other = setup(t)
  writeFileSync(other.file, raw, { mode: 0o600 })
  assert.throws(other.load)
  const previous = load()
  renameSync(db, db + '.old')
  writeFileSync(db, 'new', { mode: 0o600 })
  assert.throws(load)
  assert.throws(() => previous.save(empty()))
  assert.equal(readFileSync(file, 'utf8'), raw)
})

test('reject linked and nonprivate paths including a replacement during use', (t) => {
  const { root, file, load } = setup(t)
  load().save(sample())
  const current = load()
  const other = join(root, 'other')
  chmodSync(root, 0o755)
  assert.throws(load)
  chmodSync(root, 0o700)
  chmodSync(file, 0o640)
  assert.throws(load)
  chmodSync(file, 0o600)
  linkSync(file, other)
  assert.throws(load)
  unlinkSync(other)
  renameSync(file, other)
  const before = readFileSync(other)
  symlinkSync(other, file)
  assert.throws(load)
  assert.throws(() => current.save(empty()))
  assert.deepEqual(readFileSync(other), before)
})
