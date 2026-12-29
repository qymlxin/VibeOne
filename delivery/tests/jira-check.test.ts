import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  symlinkSync,
  linkSync,
  truncateSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'

const tool = fileURLToPath(new URL('../scripts/jira-check.ts', import.meta.url))
const examples = fileURLToPath(new URL('../deploy/examples', import.meta.url))
const projectFile = readFileSync(join(examples, 'project.json'), 'utf8')
const original = readFileSync(join(examples, 'jira.json'), 'utf8')
const fixed = { offline: true, signatureChecked: false, permissionsChecked: false }
function run(args: string[], expected: number) {
  const result = spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', tool, ...args],
    { timeout: 12000, encoding: 'utf8', maxBuffer: 8192 },
  )
  assert.equal(result.error, undefined)
  assert.equal(result.status, expected)
  assert.equal(result.stderr, '')
  assert.doesNotMatch(
    result.stdout,
    /vo-intake|secret|PRIVATE|SHOP|example|atlassian|jira\.json|10317|叶筱|10007/,
  )
  return JSON.parse(result.stdout)
}
function create(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'vo-intake-jira-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (name: string, body: string | Buffer) => {
    const path = join(dir, name)
    writeFileSync(path, body, { mode: 0o600 })
    return path
  }
  const configuration = write('project.json', projectFile)
  let index = 0
  const input = (fields: object = {}, extras: object = {}) => {
    const event = JSON.parse(original)
    Object.assign(event.issue.fields, {
      summary: 'PRIVATE-CUSTOMER',
      description: 'PRIVATE-DESCRIPTION',
      ...fields,
    })
    return write('PRIVATE-' + ++index + '.json', JSON.stringify({ ...event, ...extras }))
  }
  const base = ['--dir', dir, '--project', 'SHOP']
  const args = (...paths: string[]) => [...base, ...paths.flatMap((p) => ['--sample', p])]
  return { dir, base, args, configuration, input, write }
}
function results(...codes: string[]) {
  const compatible = codes.filter((s) => s === 'compatible').length
  return {
    ...fixed,
    compatible,
    review: codes.length - compatible,
    results: codes.map((status, i) => ({ sample: i + 1, status })),
  }
}
test('the documented source example can be checked without an instance, webhook secret or database', () => {
  const args = ['--dir', examples, '--project', 'SHOP', '--sample', join(examples, 'jira.json')]
  assert.deepEqual(run(args, 0), results('compatible'))
})
test('mixed offline samples report only fixed codes and ordinals, preserving file contents even for excluded comments', (t) => {
  const { input, dir, args, configuration } = create(t)
  const paths = [
    input(),
    input({ security: undefined }),
    input({ security: { id: 'PRIVATE' } }),
    input({ labels: [] }),
    input({ project: { key: 'SHOP', id: '10004' } }),
    input({}, { webhookEvent: 'comment_created', comment: { body: 'PRIVATE' } }),
    input({ summary: '' }),
  ]
  const before = readdirSync(dir)
  const data = paths.map((path) => readFileSync(path))
  assert.deepEqual(
    run(args(...paths), 1),
    results(
      'compatible',
      'security_missing',
      'restricted',
      'label_missing',
      'outside_scope',
      'other_event',
      'invalid_event',
    ),
  )
  assert.deepEqual(readdirSync(dir), before)
  assert.equal(readFileSync(configuration, 'utf8'), projectFile)
  assert.deepEqual(
    paths.map((path) => readFileSync(path)),
    data,
  )
})
test('the checker enforces the webhook byte limit on regular files and isolates malformed samples', (t) => {
  const { dir, args, write, input } = create(t)
  const limit = 512 * 1024
  const exact = Buffer.alloc(limit, ' ')
  Buffer.from(original).copy(exact)
  const names = [
    write('boundary.json', exact),
    write('oversized.json', Buffer.concat([exact, Buffer.from(' ')])),
    write('invalid.json', Buffer.from([0xff])),
    dir,
    join(dir, 'PRIVATE-MISSING'),
    input(),
  ]
  assert.deepEqual(
    run(args(...names), 1),
    results('compatible', 'oversize', 'invalid_event', 'unreadable', 'unreadable', 'compatible'),
  )
})
test(
  'links cannot provide event or settings files',
  { skip: process.platform === 'win32' },
  (t) => {
    const { args, dir, input, configuration } = create(t)
    const real = input(),
      alias = join(dir, 'link.json')
    symlinkSync(real, alias)
    assert.deepEqual(run(args(alias), 1), results('unreadable'))
    const hard = join(dir, 'hard.json')
    linkSync(real, hard)
    assert.deepEqual(run(args(real, hard), 1), results('unreadable', 'unreadable'))
    rmSync(configuration)
    symlinkSync(join(examples, 'project.json'), configuration)
    assert.deepEqual(run(args(alias), 2), { ...fixed, error: 'configuration' })
  },
)
test('misconfigured projects, oversize settings and invalid CLI parameters are explicit and never echo arguments', (t) => {
  const { configuration, base, args, input } = create(t)
  const sample = input()
  for (const argv of [
    base,
    [...args(sample), '--dir', 'PRIVATE'],
    [...args(sample), '--private-argument'],
    args(...Array(33).fill(sample)),
  ])
    assert.deepEqual(run(argv, 2), { ...fixed, error: 'usage' })
  assert.deepEqual(
    run(args(...Array(32).fill(sample)), 0),
    results(...Array(32).fill('compatible')),
  )
  const current = JSON.parse(projectFile).projects[0]
  for (const projects of [
    [],
    [{ id: 'SHOP' }],
    [current, current],
    [{ ...current, jira: { ...current.jira, site: 'http://127.0.0.1:1' } }],
  ]) {
    writeFileSync(configuration, JSON.stringify({ projects }))
    assert.deepEqual(run(args(sample), 2), { ...fixed, error: 'binding' })
  }
  writeFileSync(configuration, 'PRIVATE-CORRUPT')
  assert.deepEqual(run(args(sample), 2), { ...fixed, error: 'configuration' })
  truncateSync(configuration, 8 * 1024 * 1024 + 1)
  assert.deepEqual(run(args(sample), 2), { ...fixed, error: 'configuration' })
})
