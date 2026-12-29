import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectRecords } from '../apps/server/domain-checks.ts'
import { dnsServer } from './domain-dns-fixture.ts'

test('one resolver question checks exact DNS answers without retaining names or addresses', async (t) => {
  const lab = await dnsServer(t)
  const binding = { host: lab.host, record: 'A' as const, expected: ['192.0.2.1', '192.0.2.2'] }
  const read = () => inspectRecords(binding)
  assert.equal((await inspectRecords({ ...binding, host: '*.example' })).status, 'unknown')
  assert.equal((await inspectRecords({ ...binding, expected: [] })).status, 'unknown')
  assert.equal(lab.calls.length, 0)
  const normal = await read()
  assert.equal(normal.status, 'healthy', normal.summary)
  assert.match(normal.summary, /2 条记录与预期一致/)
  assert.equal(
    (await inspectRecords({ ...binding, record: 'AAAA', expected: ['2001:0DB8:0:0:0:0:0:1'] }))
      .status,
    'healthy',
  )
  const alias = () => inspectRecords({ ...binding, record: 'CNAME', expected: ['EDGE.example.'] })
  assert.equal((await alias()).status, 'healthy')
  assert.deepEqual(lab.queries, [1, 28, 5])
  assert.deepEqual(
    lab.calls,
    ['A', 'AAAA', 'CNAME'].map((record) => ({ name: lab.host + '.', record })),
  )
  for (const [mode, status, reason] of [
    ['changed', 'unhealthy', /缺少 1 条 · 新增 1 条/],
    ['extra', 'unhealthy', /缺少 0 条 · 新增 1 条/],
    ['absent', 'unhealthy', /记录不存在/],
    ['missing', 'unhealthy', /域名不存在/],
    ['failure', 'unknown', /解析/],
  ] as const) {
    lab.reply(mode)
    const result = await read()
    assert.equal(result.status, status, mode + ' ' + result.summary)
    assert.match(result.summary, reason)
    assert.doesNotMatch(result.summary, /example|192\.0|127\.0/)
  }
  lab.reply('changed')
  assert.equal((await alias()).status, 'unhealthy')
  lab.reply('approved')
  assert.equal((await read()).status, 'healthy')
})

test(
  'a silent local resolver times out once without cancelling the next check',
  { timeout: 12000 },
  async (t) => {
    const lab = await dnsServer(t)
    const read = () =>
      inspectRecords({ host: lab.host, record: 'A', expected: ['192.0.2.1', '192.0.2.2'] })
    lab.reply('silent')
    const result = await read()
    assert.equal(result.status, 'unknown')
    assert.match(result.summary, /解析超时/)
    assert.deepEqual(lab.queries, [1])
    lab.reply('approved')
    assert.equal((await read()).status, 'healthy')
  },
)
