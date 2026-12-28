import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handoffRequest, proposal } from '../apps/web/chat/proposal.ts'
import type { Agent } from '../apps/web/chat/host.ts'

const peer: Agent = { id: 'beta', name: '测试', engine: 'claude', role: 'review', fixed: false }
const fence = '\x60\x60\x60'
const wrap = (json: string) => ['答复', fence + 'vibeone-handoff', json, fence].join('\n')
const inspect = (answer: string) => proposal(answer, 'alpha', [peer, { ...peer, id: 'alpha' }])
test('the explicit handoff template projects just member names and IDs', () => {
  const draft = handoffRequest([peer])
  assert.deepEqual(JSON.parse(draft.split('\n')[1]!), [{ id: 'beta', name: '测试' }])
  assert.equal(inspect(draft), undefined)
})
test('a single terminal suggestion matches by peer id and preserves a readable message', () => {
  const message = 'a:b\n"the:task"\\\t条件 ✅'
  const response = wrap(JSON.stringify({ message, to: peer.id }, null, 2))
  assert.deepEqual(inspect(response.replaceAll('\n', '\r\n') + '\n'), { target: peer, message })
  assert.equal(proposal(response, 'alpha', []), undefined)
  assert.equal(
    inspect(wrap(JSON.stringify({ to: 'beta', message: 'a'.repeat(8000) })))?.message.length,
    8000,
  )
})
test('ordinary, duplicated, hidden, oversize and foreign requests stay plain text', () => {
  const json = '{"to":"beta","message":"核对"}'
  for (const text of [
    json,
    wrap(json) + ' tail',
    wrap(json) + '\n' + wrap(json),
    wrap('null'),
    wrap('{'),
    wrap('[]'),
    wrap('{"to":"alpha","to":"beta","message":"有效"}'),
    wrap('{"to":"beta","message":"一","mess\\u0061ge":"二"}'),
    wrap('{"to":"beta","message":"X","tool":true}'),
    ...['alpha', 'foreign', '测试', 'Beta', '  beta', null, 7].map((to) =>
      wrap(JSON.stringify({ to, message: 'a' })),
    ),
    ...['', '  ', 'a\0', '\u202eabc', '\ud800', '字'.repeat(2667), false, null, {}].map((message) =>
      wrap(JSON.stringify({ to: 'beta', message })),
    ),
  ])
    assert.equal(inspect(text), undefined)
})
