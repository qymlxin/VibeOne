import { test } from 'node:test'
import assert from 'node:assert/strict'
import { manifest } from '../apps/web/chat/catalog.ts'
import { summary } from '../apps/web/chat/summary.ts'

test('standalone Apps have one explicit capability, never a compound role or provider privilege', () => {
  const parse = (permissions: string[]) =>
    manifest.safeParse({
      id: 'local.tools',
      name: 'App',
      version: '1.0.0',
      description: 'Fixture',
      author: 'Example',
      app: 'app.mjs',
      commands: [{ id: 'open', title: 'Open' }],
      panels: [],
      permissions,
    }).success
  for (const p of [
    'selection.read',
    'composer.write',
    'activity.read',
    'storage.local',
    'insights.read',
  ]) {
    assert.equal(parse([p]), true)
    assert.equal(parse([p, 'storage.local']), false)
  }
  for (const p of [
    'runtime',
    'tools.execute',
    'composer.submit',
    'inbox.read',
    'insights.write',
    'provider',
    'approval',
    'storage.remote',
  ]) {
    assert.equal(parse([p]), false)
  }
  assert.equal(parse([]), false)
})

test('project insights preserve reported counts as decimal strings and strip unreviewed fields at every level', () => {
  const large = '90071992547409935555'
  const metric = {
    turns: 4,
    queued: 0,
    running: 1,
    cancelling: 0,
    cancelled: 0,
    failed: 1,
    interrupted: 0,
    succeeded: 2,
    contextErrors: 1,
    reported: 1,
    input: large,
    output: '0',
    credential: 'PRIVATE',
  }
  const raw = {
    schemaVersion: 1,
    members: 4,
    agents: 5,
    sessions: 2,
    archived: 1,
    metadata: 'PRIVATE',
    node: { online: true, engines: ['codex'], nodeKey: 'PRIVATE' },
    total: metric,
    last7: metric,
    last30: metric,
    days: Array.from({ length: 30 }, (_, index) => ({
      ...metric,
      date: '2026-12-' + String(index + 1).padStart(2, '0'),
    })),
    engines: { codex: metric, claude: metric, unknown: 'PRIVATE' },
  }
  const clean = summary.parse(raw)
  assert.equal(clean.total.input, large)
  assert.equal(JSON.stringify(clean).includes('PRIVATE'), false)
  for (const changes of [
    { schemaVersion: 2 },
    { total: { ...metric, input: 12 } },
    { total: { ...metric, turns: -1 } },
    { days: [] },
    { node: { online: true, engines: ['custom'] } },
  ]) {
    assert.equal(summary.safeParse({ ...raw, ...changes }).success, false)
  }
})
