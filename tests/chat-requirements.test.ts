import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  blank,
  brief,
  draft,
  handoff,
  issue,
  limit,
  readRecords,
} from '../apps/web/chat/requirements/model.ts'
import { bytes } from '../apps/web/chat/host.ts'

const card = {
  ...blank('导出 👋'),
  title: '导出数据',
  source: 'VO-123',
  acceptance: '只限本项目',
  tasks: [
    { text: '验证隔离', done: false },
    { text: '确认范围', done: true },
  ],
}
const row = { id: randomUUID(), revision: randomUUID(), updatedAt: 1, value: JSON.stringify(card) }

test('requirements bound UTF-8 storage and validate every task and visible field', () => {
  const exact = { ...card, design: 'x'.repeat(limit - bytes(row.value)) }
  assert.equal(issue(card), '')
  assert.equal(issue(exact), '')
  for (const bad of [
    blank(),
    { ...card, title: '  ' },
    { ...card, goal: 'a\u200bb' },
    { ...card, source: 'ok\nsecret' },
    { ...card, goal: '\ud800' },
    { ...exact, review: '验' },
    { ...card, tasks: [{ text: '', done: false }] },
    { ...card, tasks: Array(65).fill(card.tasks[0]) },
  ])
    assert.ok(issue(bad))
})

test('unknown versions and malformed cards remain untouched without blocking other records', () => {
  const entries = readRecords({
    items: [
      row,
      null,
      { ...row, value: '{' },
      { ...row, value: JSON.stringify({ ...card, version: 2 }) },
      { ...row, value: JSON.stringify({ ...card, extra: 1 }) },
    ],
  })
  assert.deepEqual(entries, {
    entries: [{ id: row.id, revision: row.revision, updatedAt: 1, card }],
    skipped: 4,
  })
  assert.throws(() => readRecords({ data: [] }))
})

test('a draft is editable text and a reviewed handoff has only the selected passage', () => {
  assert.match(brief(card), /VO-123/)
  assert.match(brief(card), /\[x\] 确认范围/)
  assert.match(draft(card, '只读评审'), /请只读评审/)
  assert.match(draft(card, '发布计划'), /不执行发布/)
  const json = handoff('VO', row.revision, '仅交接这一行。')
  assert.deepEqual(JSON.parse(json), {
    specversion: '1.0',
    type: 'io.vibeone.chat.excerpt.v1',
    source: 'urn:vibeone:chat:VO',
    id: row.revision,
    datacontenttype: 'application/json',
    data: { text: '仅交接这一行。' },
  })
  for (const value of [' ', 'ab\0', '🦀'.repeat(12001)]) {
    assert.throws(() => handoff('VO', row.revision, value))
  }
  assert.throws(() => handoff('VO/2', row.revision, 'ok'))
  assert.throws(() => handoff('VO', 'invalid', 'ok'))
})
