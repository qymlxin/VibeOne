import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../packages/contracts/commands.ts'
import { createServer } from '../apps/server/server.ts'
import { scenario, testKey } from './fixtures.ts'

const report = '接口验证 🧑‍💻\r\nA\tB\n核对 e\u0301\r完成'
const done = { type: 'task.move', taskId: 'T-1', status: 'done' }
const passed = { type: 'review.check', criterion: 0, verdict: 'passed' }
const approve = { type: 'review.decide', outcome: 'approve' }

test('completion, submission, verification and signature require usable human text', () => {
  for (const action of [done, { type: 'review.submit' }, passed, approve]) {
    const field = action.type === 'review.decide' ? 'reason' : 'evidence'
    const parse = (s: string) =>
      command.safeParse({ ...action, id: 'ONE-1', version: 1, [field]: s })
    for (const invalid of [
      '\0',
      'A\0B',
      '\u000bTest',
      'Test\f',
      'A\u001bB',
      'Test\u007f',
      '\u009fTest',
      '\ud800',
      'task\udfff',
      '\t\r\n ',
      ' \u200d\u200b\u2060\ufe0f ',
      'x'.repeat(2401),
    ]) {
      const result = parse(invalid)
      assert.equal(result.success, false, action.type + ' ' + JSON.stringify(invalid))
      assert.deepEqual(result.error?.issues[0]?.path, [field])
    }
    assert.equal(parse('x'.repeat(2400)).success, true)
    const valid = parse('  ' + report + '  ')
    assert.ok(valid.success)
    assert.equal(Reflect.get(valid.data, field), report)
  }
})

test('the API rejects broken evidence before saving a request key or audit and permits correction', async (t) => {
  const { config, store, read, id, advance } = scenario(t)
  const app = await createServer({ config, store, origin: 'https://proof.example.test' })
  t.after(() => app.close())
  async function submit(value: Record<string, unknown>, user: string) {
    const old = read()
    const before = store.history('ONE')
    const send = (text: string) =>
      app.inject({
        method: 'POST',
        url: '/api/projects/ONE/commands',
        headers: {
          host: 'proof.example.test',
          authorization: 'Bearer ' + testKey('USER_' + user),
          'idempotency-key': 'proof-test-' + old.version,
        },
        payload: {
          id,
          version: old.version,
          ...value,
          [value.type === 'review.decide' ? 'reason' : 'evidence']: text,
        },
      })
    const bad = await send(value.type === 'review.check' ? '\0' : 'Private\0value')
    assert.equal(bad.statusCode, 400)
    assert.equal(bad.json().code, 'invalid_input')
    assert.doesNotMatch(bad.body, /Private/)
    assert.deepEqual(read(), old)
    assert.deepEqual(store.history('ONE'), before)
    const saved = await send(report)
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal((await send(report)).statusCode, 200)
    assert.equal(read().version, old.version + 1)
  }
  advance('development')
  await submit(done, 'DEVELOPER')
  assert.equal(read().tasks[0]?.evidence, report)
  await submit({ ...done, taskId: 'T-2' }, 'DEVELOPER')
  await submit({ type: 'review.submit' }, 'DEVELOPER')
  advance('acceptance')
  await submit(passed, 'REVIEWER')
  await submit({ ...passed, criterion: 1 }, 'REVIEWER')
  await submit(approve, 'REVIEWER')
  const item = read()
  assert.equal(item.stage, 'release')
  const decision = item.decisions.at(-1)!
  assert.equal(decision.evidence, report)
  assert.equal(decision.reason, report)
  assert.deepEqual(
    decision.acceptance?.checks.map((c) => c.evidence),
    [report, report],
  )
})
