import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './fixtures.ts'
import { receive, triage, type Incoming } from '../apps/server/intake.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { page, pageQuery } from '../apps/server/views.ts'

test('group only authenticated chat receipts by exact project, channel, application and conversation', (t) => {
  const chat = { appId: 'same', secret: 'CHAT', conversations: ['a_private_address', 'b'] }
  const { store, project, member } = fixture(t, {
    dingtalk: chat,
    feishu: { ...chat, secret: 'OTHER' },
  })
  const event = (externalId: string, patch: Partial<Incoming> = {}): Incoming => ({
    source: 'dingtalk',
    externalId,
    text: '账单 ' + externalId,
    author: '客服',
    origin: '群聊',
    chat: { address: 'a_private_address' },
    ...patch,
  })
  const record = (row: { id: string }, project = 'ONE') => store.get(project, 'intake', row.id)
  const first = store.atomic(() => {
    const raw = event('first')
    const item = record(receiveVerified(store, project, raw))
    assert.match(item.conversation!, /^[0-9a-f]{64}$/)
    assert.doesNotMatch(JSON.stringify(item), /a_private_address/)
    assert.equal(store.count('ONE', 'replyAddress'), 0)
    assert.equal(record(receive(store, project.id, event('not-verified'))).conversation, undefined)
    for (const [i, change] of [
      { chat: { address: 'not_allowed' } },
      { chat: undefined },
      { source: 'github' as const },
    ].entries()) {
      const other = record(receiveVerified(store, project, event('omitted-' + i, change)))
      assert.equal(other.conversation, undefined)
    }
    for (const [i, change] of [
      { chat: { address: 'b' } },
      { source: 'feishu' as const },
    ].entries()) {
      const other = record(receiveVerified(store, project, event('diff-' + i, change)))
      assert.ok(other.conversation && other.conversation !== item.conversation)
    }
    assert.notEqual(
      record(receiveVerified(store, { ...project, id: 'OTHER' }, raw), 'OTHER').conversation,
      item.conversation,
    )
    const newApp = { ...project, dingtalk: { ...chat, appId: 'new' } }
    assert.notEqual(
      record(receiveVerified(store, newApp, event('new-app'))).conversation,
      item.conversation,
    )
    const duplicate = receiveVerified(store, newApp, raw)
    assert.ok(duplicate.duplicate)
    assert.equal(record(duplicate).conversation, item.conversation)
    return item
  })
  const ctx = { store, project, member: member('product') }
  store.atomic(() => {
    triage(ctx, { type: 'intake.dismiss', items: [first.id], reason: 'duplicate' })
    for (let i = 0; i < 43; i++)
      receiveVerified(store, project, event('group-' + i, { origin: '重命名' }))
  })
  const select = (extra: object = {}) =>
    page(
      ctx,
      pageQuery.parse({
        kind: 'intake',
        scope: 'pending',
        conversation: first.conversation,
        ...extra,
      }),
    )
  assert.equal(select().total, 43)
  assert.equal(select({ offset: 40 }).items.length, 3)
  assert.equal(select({ scope: 'all' }).total, 44)
  assert.equal(select({ scope: 'dismissed' }).total, 1)
  assert.equal(select({ source: 'feishu' }).total, 0)
  assert.equal(select({ q: 'group-42' }).total, 1)
  assert.equal(select({ q: '账单', source: 'dingtalk' }).total, 43)
  assert.throws(() => select({ kind: 'audit' }))
  assert.throws(() => select({ conversation: '群聊' }))
})
