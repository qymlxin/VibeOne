import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Host, trigger, mergePage, type Turn } from '../apps/web/chat/host.ts'
test('chat composer replaces a token at the caret without turning links and paths into commands', () => {
  assert.deepEqual(trigger('这里 @架构师 请看', 5), { from: 3, to: 7, kind: '@', query: '架' })
  assert.equal(trigger('https://example.com', 19), undefined)
  assert.equal(trigger('name@work', 9), undefined)
  assert.equal(trigger('先 /pla', 6)?.query, 'pla')
})
test('page overlap is fresh and gaps are not spliced together', () => {
  const seq = (...ns: number[]) => ns.map((seq) => ({ seq }) as Turn)
  assert.deepEqual(mergePage(seq(1, 2), seq(2, 3)), seq(1, 2, 3))
  assert.deepEqual(mergePage(seq(2, 3), seq(5, 6)), seq(5, 6))
})
test('receipt loss reuses the operation ID only for the same command until acknowledged', async (t) => {
  const ids: string[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, options: RequestInit) => {
    ids.push(new Headers(options.headers).get('Idempotency-Key')!)
    if (ids.length === 1) throw Error('timeout')
    return Response.json({ id: 'item' })
  })
  const host = new Host('private')
  const send = (project = 'VO') =>
    host.command(project, { type: 'turn.send', id: 'one', agentId: 'steward', text: 'hello' })
  await assert.rejects(send(), /回执/)
  await send('OTHER')
  await send()
  await send()
  assert.equal(ids[0], ids[2])
  assert.notEqual(ids[0], ids[1])
  assert.notEqual(ids[2], ids[3])
})
