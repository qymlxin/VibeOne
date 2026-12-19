import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { contracts } from '../scripts/contracts.ts'
import { fixture } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'
import { seriesLabels } from '../packages/contracts/prometheus.ts'
import { command } from '../packages/contracts/commands.ts'

test('each documented API operation exists with matching parameters, credentials and self-contained references', async (t) => {
  const { config, store } = fixture(t)
  const app = await createServer({ config, store, origin: 'http://127.0.0.1' })
  t.after(() => app.close())
  await app.ready()
  const docs = contracts('test')
  const api = docs['openapi.json']
  const seen = new Set<string>()
  for (const [url, verbs] of Object.entries(api.paths))
    for (const [verb, entry] of Object.entries(verbs)) {
      const method = verb === 'get' ? 'GET' : 'POST'
      const route = url.replace(/\{(\w+)\}/g, ':$1')
      assert.ok(app.hasRoute({ method, url: route }), route)
      const op = entry as {
        operationId: string
        parameters: { in: string; name: string; required: boolean }[]
        security: Record<string, unknown>[]
      }
      assert.ok(op.operationId && !seen.has(op.operationId))
      seen.add(op.operationId)
      assert.deepEqual(
        op.parameters.filter((p) => p.in === 'path' && p.required).map((p) => p.name),
        [...url.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
      )
      if (url.startsWith('/api/')) {
        const scheme = Object.keys(op.security[0]!)[0]!
        assert.ok(Object.hasOwn(api.components.securitySchemes, scheme))
        assert.equal(scheme === 'member', url.startsWith('/api/projects/'))
      } else assert.deepEqual(op.security, [])
      if (route.endsWith('/commands'))
        assert.ok(
          op.parameters.some(
            (p) => p.in === 'header' && p.name === 'Idempotency-Key' && p.required,
          ),
        )
    }
  assert.ok(seen.has('previewRuntime'))
  assert.ok(seen.has('previewConnections'))
  assert.ok(seen.has('previewTicketImport') && seen.has('ticketImports'))
  assert.ok(seen.has('ownedWork'))
  assert.ok(seen.has('sourceReplies'))
  assert.ok(seen.has('incidentReview'))
  for (const name of [
    'memberDirectory',
    'changeMember',
    'iterationWorkload',
    'requirementDependencies',
  ])
    assert.ok(seen.has(name))
  assert.ok(seen.has('feishuQuestions'))
  assert.equal(seen.size, 47)
  assert.ok(seen.has('workerSetup'))
  assert.ok(seen.has('exportAudit') && seen.has('collectAudit'))
  assert.ok(seen.has('notifications'))
  for (const operation of ['iterations', 'iterationBacklog', 'iteration'])
    assert.ok(seen.has(operation))
  assert.ok(seen.has('readDraft'))
  assert.ok(seen.has('myDrafts'))
  assert.ok(seen.has('projectFlow'))
  assert.ok(seen.has('usage'))
  assert.ok(seen.has('readiness'))
  const serialized = JSON.stringify(api)
  assert.ok(!serialized.includes('test-only-'))
  assert.ok(!serialized.includes('/runners/'))
  for (const [, pointer] of serialized.matchAll(/"\$ref":"([^"]+)"/g)) {
    assert.ok(pointer!.startsWith('#/components/schemas/'))
    assert.ok(Object.hasOwn(api.components.schemas, pointer!.split('/').at(-1)!))
  }
  assert.equal(docs['command.schema.json'].oneOf?.length, command.options.length)
  const { $schema: _dialect, ...raw } = docs['command.schema.json']
  assert.deepEqual(api.components.schemas.Command, raw)
})

test('public schema patterns avoid Unicode property escapes while the live contract checks the full alphabet', () => {
  const documents = contracts('0.3.0')
  let patterns = 0
  JSON.stringify(documents, (key, value) => {
    if (key === 'pattern' && typeof value === 'string') {
      patterns++
      assert.doesNotMatch(value, /\\[pP]\{/)
      assert.doesNotThrow(() => new RegExp(value, 'u'))
    }
    return value
  })
  assert.ok(patterns > 40)
  const valid = (value: string) => seriesLabels.safeParse([{ name: 'service', value }]).success
  assert.ok(valid('客户中心_1'))
  assert.ok(valid('𠮷'.repeat(128)))
  for (const invalid of ['𠮷'.repeat(129), 'emoji✨', 'alpha"', '\u200b', 'a b', 'bad\n', 'x{y}'])
    assert.equal(valid(invalid), false)
})

test('contract export runs independently of customer configuration and refuses replacement', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'vibeone-contracts-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('../scripts/export-contracts.ts', import.meta.url))
  const run = () =>
    spawnSync(process.execPath, ['--experimental-strip-types', script, '--dir', 'out'], {
      cwd: tmp,
      env: { VIBEONE_CONFIG: 'missing.json' },
      encoding: 'utf8',
    })
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  const dir = join(tmp, 'out')
  assert.deepEqual(readdirSync(dir).sort(), [
    'command.schema.json',
    'openapi.json',
    'project.schema.json',
    'setup.schema.json',
  ])
  const api = JSON.parse(readFileSync(join(dir, 'openapi.json'), 'utf8'))
  assert.equal(api.openapi, '3.1.1')
  assert.deepEqual(api, JSON.parse(JSON.stringify(contracts(api.info.version)['openapi.json'])))
  const second = run()
  assert.notEqual(second.status, 0)
  assert.match(second.stderr, /EEXIST/)
})
