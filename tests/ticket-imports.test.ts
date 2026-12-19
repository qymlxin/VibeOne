import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fixture, sampleBrief } from './fixtures.ts'
import type { Context } from '../apps/server/context.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { Store } from '../apps/server/store.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { previewTickets, ticketImports } from '../apps/server/ticket-imports.ts'
import { exportAudit } from '../apps/server/audit-export.ts'
import { feedbackDesk } from '../apps/server/feedback.ts'
import { receiveVerified, replyAddress } from '../apps/server/return-address.ts'
import { pluginGroups } from '../packages/contracts/catalog.ts'
import {
  ticketPreview,
  ticketHistory,
  ticketKey,
  type TicketRow,
} from '../packages/contracts/ticket-imports.ts'

const original = {
  line: 2,
  system: 'dingtalk',
  ticket: '0007',
  title: '客服标题',
  body: '\n源内容\n',
  author: '原作者',
  opened: '2025-04-04T11:15:00+08:00',
}
const other = { line: 5, system: '订单', ticket: '0007', body: '=1+2' }
function environment(t: TestContext, patch: Record<string, unknown> = {}) {
  const app = fixture(t, patch)
  const ctx = { project: app.project, store: app.store, member: app.member('product') }
  return { ...app, ctx }
}
function preview(ctx: Context, rows: TicketRow[]) {
  return ticketPreview.parse(previewTickets(ctx, { rows }))
}
function prepare(ctx: Context, rows: TicketRow[]) {
  const { token } = preview(ctx, rows)
  assert.ok(token)
  return { type: 'import.tickets' as const, rows, token }
}
function act(ctx: Context, input: unknown, key: string = randomUUID()) {
  return executeCommand(ctx, new Runs(ctx.store), key, input)
}
const conflict = { statusCode: 409 }
const denied = { statusCode: 403 }
test('one reviewed batch creates only pending historical inbox rows with local redacted audit', (t) => {
  const { ctx, store, project, config } = environment(t, {
    subscriptions: [
      {
        id: 'all',
        name: 'All',
        url: 'https://example.org/model',
        signingKey: 'HOOK_SIGNING',
        events: pluginGroups,
      },
    ],
    dingtalk: {
      appId: 'ding',
      secret: 'APP_VALUE',
      conversations: ['group'],
      feedback: { conversations: ['group'], robotCode: 'robot' },
    },
  })
  new Plugins(config, store)
  const rows = [original, { ...original, line: 4 }, other]
  const payload = prepare(ctx, rows)
  assert.equal(store.count('ONE', 'intake'), 0)
  assert.equal(store.count('ONE', 'ticketImport'), 0)
  assert.equal(store.history('ONE').length, 0)
  assert.equal(store.db.prepare('SELECT * FROM requests').get(), undefined)
  const batch = act(ctx, payload)
  const [formula, item] = store.list('ONE', 'intake')
  assert.equal(store.count('ONE', 'intake', 'pending'), 2)
  for (const kind of [
    'requirement',
    'run',
    'intakeDraft',
    'replyAddress',
    'feedback',
    'delivery',
  ] as const)
    assert.equal(store.count('ONE', kind), 0)
  assert.equal(item?.externalId, ticketKey(original))
  assert.equal(item?.source, 'csv')
  assert.equal(item?.origin, 'dingtalk · 0007')
  assert.equal(item?.text, '客服标题\n\n源内容\n')
  assert.equal(item?.author, '原作者')
  assert.equal(item?.url, undefined)
  assert.equal(item?.conversation, undefined)
  assert.deepEqual(item?.imported, {
    batch: batch.id,
    line: 2,
    system: 'dingtalk',
    ticket: '0007',
    title: '客服标题',
    opened: original.opened,
    hasAuthor: true,
  })
  assert.equal(formula?.text, '=1+2')
  assert.equal(formula?.author, '未记录')
  assert.equal(formula?.imported?.line, 5)
  const history = ticketHistory.parse(ticketImports(ctx, {}))
  assert.equal(history.total, 1)
  assert.deepEqual(history.items, [
    {
      id: batch.id,
      createdAt: history.items[0]!.createdAt,
      by: { id: 'product', name: 'product' },
      added: 2,
      skipped: 1,
    },
  ])
  const audit = store.history('ONE')
  assert.deepEqual(
    audit.map((a) => [a.type, a.subject]),
    [
      ['import.complete', batch.id],
      ['import.item', formula!.id],
      ['import.item', item!.id],
    ],
  )
  assert.match(audit[2]!.note, /CSV 第 2 行/)
  assert.ok(audit.every((a) => a.actor.id === 'product'))
  const exported = exportAudit(store, 'ONE', {})
  assert.deepEqual(
    exported.events.map((e) => e.type),
    ['io.vibeone.import.item', 'io.vibeone.import.item', 'io.vibeone.import.complete'],
  )
  for (const data of [history, audit, exported, store.db.prepare('SELECT * FROM requests').all()])
    assert.doesNotMatch(JSON.stringify(data), /客服标题|源内容|原作者|dingtalk|=1\+2/)
  const requirement = act(ctx, {
    type: 'requirement.create',
    items: [item!.id],
    value: sampleBrief,
  })
  const linked = store.get('ONE', 'intake', item!.id)
  assert.deepEqual(linked.imported, item!.imported)
  assert.equal(linked.requirement, requirement.id)
  assert.equal(replyAddress(store, project, linked), undefined)
  assert.deepEqual(feedbackDesk(ctx, requirement.id), { targets: [], history: [] })
  assert.doesNotMatch(JSON.stringify(store.history('ONE')), /客服标题|源内容|原作者|dingtalk/)
  assert.doesNotMatch(
    JSON.stringify(store.list('ONE', 'delivery')),
    /客服标题|源内容|原作者|dingtalk/,
  )
  const verified = store.atomic(() =>
    receiveVerified(store, project, {
      source: 'dingtalk',
      externalId: ticketKey(original),
      origin: 'Verified group',
      author: 'Real',
      text: 'Real message',
      chat: { address: 'group', group: true, robotCode: 'robot' },
    }),
  )
  assert.equal(verified.duplicate, false)
  assert.notEqual(verified.id, linked.id)
  assert.ok(store.find('ONE', 'replyAddress', verified.id))
  assert.equal(store.find('ONE', 'replyAddress', linked.id), undefined)
  assert.equal(preview(ctx, rows).items[0]?.existing?.requirement, requirement.id)
})
test('previews bind human roles, project, content, source labels and physical line numbers', (t) => {
  const { ctx, member, store } = environment(t)
  const input = prepare(ctx, [original])
  const key = randomUUID()
  const second = { ...ctx, project: { ...ctx.project, id: 'TWO' } }
  const admin = { ...ctx, member: member('admin') }
  for (const role of ['viewer', 'operator', 'reviewer', 'developer'] as const) {
    const guest = { ...ctx, member: member(role) }
    assert.throws(() => preview(guest, [original]), denied)
    assert.throws(() => ticketImports(guest, {}), denied)
    assert.throws(() => act(guest, input, key), denied)
  }
  for (const otherCtx of [
    admin,
    second,
    { ...ctx, member: { ...ctx.member, roles: ['product' as const, 'viewer' as const] } },
  ])
    assert.throws(() => act(otherCtx, input, key), conflict)
  for (const patch of [
    { line: 3 },
    { ticket: '7' },
    { system: 'Changed' },
    { title: '改动' },
    { body: '改动' },
    { author: '张三' },
    { opened: '2025-04-03' },
  ])
    assert.throws(() => act(ctx, { ...input, rows: [{ ...original, ...patch }] }, key), conflict)
  assert.throws(() => act(ctx, { ...input, token: '0'.repeat(64) }, key), conflict)
  assert.equal(store.count('ONE', 'ticketImport'), 0)
  const applied = act(ctx, input, key)
  assert.deepEqual(act(ctx, input, key), applied)
  assert.throws(() => act(ctx, { ...input, rows: [other] }, key), conflict)
  assert.throws(
    () => act({ ...ctx, member: { ...ctx.member, roles: ['developer'] } }, input, key),
    denied,
  )
  assert.deepEqual(ticketImports(second, {}), { total: 0, items: [], offset: 0 })
  const fromSecond = act(second, prepare(second, [original]), key)
  assert.notEqual(applied.id, fromSecond.id)
  assert.notEqual(store.list('ONE', 'intake')[0]?.id, store.list('TWO', 'intake')[0]?.id)
  assert.equal(ticketImports(admin, {}).total, 1)
  act(admin, prepare(admin, [other]))
  assert.equal(ticketImports(admin, {}).items[0]?.by.id, 'admin')
  assert.equal(ticketImports(second, {}).total, 1)
})
test('concurrent imports and human triage invalidate stale previews without partial additions', (t) => {
  const { ctx, store, member } = environment(t)
  const both = prepare(ctx, [original, other])
  const admin = { ...ctx, member: member('admin') }
  act(admin, prepare(admin, [original]))
  assert.throws(() => act(ctx, both), conflict)
  assert.equal(store.count('ONE', 'intake'), 1)
  const [saved] = store.list('ONE', 'intake')
  const next = prepare(ctx, both.rows)
  act(ctx, { type: 'intake.dismiss', items: [saved!.id], reason: '重复' })
  assert.throws(() => act(ctx, next), conflict)
  const dismissed = preview(ctx, [original])
  assert.equal(dismissed.skipped, 1)
  assert.equal(dismissed.token, undefined)
  assert.equal(dismissed.items[0]?.existing?.state, 'dismissed')
  act(ctx, { type: 'intake.restore', items: [saved!.id] })
  assert.throws(() => act(ctx, next), conflict)
  act(ctx, { type: 'intake.dismiss', items: [saved!.id], reason: '再次忽略' })
  const fresh = prepare(ctx, both.rows)
  assert.notEqual(fresh.token, next.token)
  act(ctx, fresh)
  assert.equal(store.get('ONE', 'intake', saved!.id).state, 'dismissed')
  assert.equal(store.count('ONE', 'intake', 'pending'), 1)
  assert.deepEqual(
    ticketImports(ctx, {}).items.map((r) => [r.added, r.skipped]),
    [
      [1, 1],
      [1, 0],
    ],
  )
  const repeated = preview(ctx, [original, other])
  assert.equal(repeated.added, 0)
  assert.equal(repeated.skipped, 2)
  assert.equal(repeated.token, undefined)
  assert.throws(() => act(ctx, fresh), conflict)
  assert.equal(store.count('ONE', 'ticketImport'), 2)
})
test('conflicts block new rows and preserve distinctions between omitted, title-only and body-only fields', (t) => {
  const { ctx, store } = environment(t)
  const rows = [
    { line: 2, ticket: '1', system: 'X', title: '首行' },
    { line: 3, ticket: '2', system: 'Y', body: '首行' },
  ]
  act(ctx, prepare(ctx, rows))
  assert.equal(preview(ctx, rows).skipped, 2)
  const [a, b] = rows
  const changed = [{ ...a!, author: '未记录' }, { ...b!, body: undefined, title: '首行' }, other]
  const review = preview(ctx, changed)
  assert.equal(review.added, 1)
  assert.equal(review.conflicts, 2)
  assert.equal(review.token, undefined)
  assert.deepEqual(
    review.items.map((r) => r.changes),
    [['author'], ['title', 'body'], undefined],
  )
  assert.throws(() => act(ctx, { ...prepare(ctx, [other]), rows: changed }), conflict)
  assert.equal(store.count('ONE', 'intake'), 2)
  assert.equal(
    preview(ctx, [original, { ...original, line: 3, title: '冲突' }, other]).token,
    undefined,
  )
  assert.equal(store.count('ONE', 'ticketImport'), 1)
})
test('late failure rolls back the receipt, every item, audit, and idempotency key', (t) => {
  const { ctx, store } = environment(t)
  const input = prepare(ctx, [original, other])
  const key = randomUUID()
  store.db.exec(
    "CREATE TEMP TRIGGER unavailable BEFORE INSERT ON requests BEGIN SELECT RAISE(ABORT,'busy'); END",
  )
  assert.throws(() => act(ctx, input, key), /busy/)
  assert.equal(store.count('ONE', 'ticketImport'), 0)
  assert.equal(store.count('ONE', 'intake'), 0)
  assert.equal(store.history('ONE').length, 0)
  assert.equal(store.db.prepare('SELECT * FROM requests').get(), undefined)
  store.db.exec('DROP TRIGGER unavailable')
  const result = act(ctx, input, key)
  assert.deepEqual(act(ctx, input, key), result)
  assert.equal(store.count('ONE', 'ticketImport'), 1)
  assert.equal(store.count('ONE', 'intake'), 2)
  assert.equal(store.history('ONE').length, 3)
})
test('history is paged and receipt counts stay exact at the maximum batch size', (t) => {
  const { ctx, store } = environment(t)
  const full = Array.from({ length: 200 }, (_, i) => ({
    ...original,
    ticket: String(i),
    line: i + 2,
  }))
  const first = act(ctx, prepare(ctx, full))
  assert.equal(preview(ctx, full).skipped, 200)
  for (let i = 0; i < 20; i++) act(ctx, prepare(ctx, [{ ...other, ticket: 'next-' + i }]))
  assert.equal(store.count('ONE', 'intake'), 220)
  assert.equal(ticketHistory.parse(ticketImports(ctx, {})).items.length, 20)
  const tail = ticketHistory.parse(ticketImports(ctx, { offset: '20' }))
  assert.equal(tail.total, 21)
  assert.equal(tail.items.length, 1)
  assert.equal(tail.items[0]?.id, first.id)
  assert.equal(tail.items[0]?.added, 200)
  assert.equal(exportAudit(store, 'ONE', {}).events.length, 241)
})
test('a fresh process can replay a committed request and inspect receipts but must re-review a pending preview', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vo-planning-imports-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { ctx } = environment(t)
  const path = join(dir, 'db.sqlite')
  const store = new Store(path)
  const disk = { ...ctx, store }
  const key = randomUUID()
  const command = prepare(disk, [original])
  const result = act(disk, command, key)
  const pending = prepare(disk, [other])
  store.close()
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      [
        "import assert from 'node:assert/strict';import { readFileSync } from 'node:fs'",
        "import { Store } from './apps/server/store.ts'; import { Runs } from './apps/server/runs.ts'",
        "import { ticketImports,previewTickets } from './apps/server/ticket-imports.ts'",
        "import { executeCommand } from './apps/server/commands.ts'",
        "import { settings,testKey } from './tests/fixtures.ts';import { loadConfig } from './apps/server/config.ts'",
        "const {path,command,key,result,pending}=JSON.parse(readFileSync(0,'utf8'))",
        "const project=loadConfig(settings(),testKey).projects[0],store=new Store(path),ctx={store,project,member:project.members.find(m=>m.id==='product')}",
        'const apply=(k,p)=>executeCommand(ctx,new Runs(store),k,p)',
        'assert.deepEqual(apply(key,command),result)',
        "assert.throws(()=>apply('pending-key',pending),{statusCode:409})",
        'assert.equal(ticketImports(ctx,{}).items[0].id,result.id)',
        "assert.equal(store.list('ONE','intake')[0].imported.batch,result.id)",
        'assert.equal(previewTickets(ctx,{rows:command.rows}).skipped,1)',
        "assert.equal(store.history('ONE').length,2);store.close()",
      ].join('\n'),
    ],
    {
      input: JSON.stringify({ path, command, key, result, pending }),
      encoding: 'utf8',
      timeout: 15000,
    },
  )
  assert.equal(child.status, 0, child.stderr)
})

test('re-import preserves the original ticket and its link during withdrawal and after restoration', (t) => {
  const { ctx, store } = environment(t)
  const payload = prepare(ctx, [original])
  act(ctx, payload)
  const [ticket] = store.list('ONE', 'intake')
  const ref = act(ctx, { type: 'requirement.create', items: [ticket!.id], value: sampleBrief })
  const paused = act(ctx, {
    type: 'requirement.withdraw',
    id: ref.id,
    version: ref.version,
    iteration: null,
    reason: 'Scope review',
  })
  const check = () => {
    const same = preview(ctx, [original])
    assert.equal(same.added, 0)
    assert.equal(same.token, undefined)
    assert.equal(same.items[0]?.existing?.requirement, ref.id)
    assert.equal(preview(ctx, [{ ...original, body: 'Different text' }]).conflicts, 1)
    assert.equal(store.count('ONE', 'intake'), 1)
    assert.equal(store.count('ONE', 'requirement'), 1)
    assert.equal(store.count('ONE', 'replyAddress'), 0)
    assert.equal(store.count('ONE', 'run'), 0)
  }
  check()
  act(ctx, { type: 'requirement.restore', id: ref.id, version: paused.version, reason: 'Approved' })
  check()
})
