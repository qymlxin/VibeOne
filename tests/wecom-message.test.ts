import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Plugins } from '../apps/server/plugins.ts'
import { draftFromIntake, draftTarget } from '../apps/server/bot.ts'
import assert from 'node:assert/strict'
import { fixture, settings, testKey, sampleBrief } from './fixtures.ts'
import { moment, wecom, wecomFrame, wecomDirect } from './wecom-fixture.ts'
import { loadConfig, type Project } from '../apps/server/config.ts'
import { page, pageQuery } from '../apps/server/views.ts'
import { wecomMessage, wecomPolicy } from '../apps/server/wecom-message.ts'
import { receiveChat } from '../apps/server/chat.ts'
import { triage, receive } from '../apps/server/intake.ts'

const sender = (userid: string) => ({ userid, corpid: wecom.corpId })
const read = (p: Project, raw: unknown, auth = moment - 30_000, now = moment) =>
  wecomMessage(p, raw, auth, now)
const compat = { ...wecom, allowMissingTime: true, allowMissingCorp: true }

test('only exact text callbacks from the current bot, corporate user and authorized group or DM pass', (t) => {
  const { project } = fixture(t, { wecom: compat })
  const raw = wecomFrame()
  const allowed = read(project, raw)
  assert.equal(allowed.check, 'accepted')
  assert.equal(allowed.entry?.text, '门店需要在退款报表中按品类筛选订单。')
  assert.deepEqual(allowed.entry?.wecom, {
    corporate: true,
    chat: 'group',
    policy: wecomPolicy(project),
    sentAt: new Date(moment).toISOString(),
    messageId: raw.body.msgid,
  })
  assert.equal(read(project, wecomDirect()).entry?.origin, '私聊')
  assert.equal(
    read(project, wecomFrame({ chatid: 'wr_stock', from: sender('lin') })).check,
    'accepted',
  )
  const missingGroup = wecomFrame()
  delete missingGroup.body.chatid
  for (const example of [
    undefined,
    {},
    [],
    null,
    { ...raw, cmd: 'aibot_event_callback' },
    { ...raw, headers: {} },
    { ...raw, errcode: 40001 },
    { ...raw, is_bot: true },
    { ...raw, corpid: 'another' },
    missingGroup,
    wecomDirect('chen'),
    ...[
      { aibotid: 'aibot_other' },
      { from: sender(wecom.botId) },
      { from: sender('Chen') },
      { from: sender('lin') },
      { chatid: 'wr_stock' },
      { chattype: 'single', from: sender('lin') },
      { from: { ...sender('chen'), corpid: 'ww_other' } },
      { from: { ...sender('chen'), is_bot: true } },
      { from: { ...sender('chen'), type: 'bot' } },
      { botid: 'unexpected' },
      { msgtype: 'voice' },
      { msgtype: 'mixed' },
      { msgid: '' },
      { msgid: 'invalid id' },
      { msgid: 'https://other.example' },
      { msgid: 'x'.repeat(301) },
      { text: { content: '\n ' } },
      { text: { content: 'x\0' } },
      { text: { content: 'x'.repeat(24001) } },
      { text: { content: '@bot 【VibeOne · ONE-1】转发' } },
    ].map((v) => wecomFrame(v)),
  ])
    assert.equal(read(project, example).entry, undefined)
  assert.equal(read({ ...project, wecom: undefined }, raw).entry, undefined)
})

test('missing evidence requires separate approvals and never waives contradictory fields or timestamps', (t) => {
  const { project } = fixture(t, { wecom })
  const check = (corp: boolean, time: boolean, raw: unknown) =>
    read(
      { ...project, wecom: { ...project.wecom!, allowMissingCorp: corp, allowMissingTime: time } },
      raw,
    )
  const noCorp = wecomFrame({ from: { userid: 'chen' } })
  const noTime = wecomFrame()
  delete noTime.body.create_time
  const neither = structuredClone(noCorp)
  delete neither.body.create_time
  assert.deepEqual(check(false, false, noCorp), { check: 'missingCorp' })
  assert.deepEqual(check(false, false, noTime), { check: 'missingTime' })
  assert.deepEqual(check(false, false, neither), { check: 'missingBoth' })
  for (const corp of [true, false])
    for (const time of [true, false]) {
      assert.equal(!!check(corp, time, noCorp).entry, corp)
      assert.equal(!!check(corp, time, noTime).entry, time)
      assert.equal(!!check(corp, time, neither).entry, corp && time)
    }
  const limited = check(true, true, neither)
  assert.equal(limited.check, 'limited')
  assert.equal(limited.entry?.wecom?.corporate, false)
  assert.equal(limited.entry?.wecom?.sentAt, undefined)
  for (const corpid of [undefined, null, '', ' ', 'ww_other', 0, [], {}]) {
    assert.equal(
      check(true, true, wecomFrame({ from: { userid: 'chen', corpid } })).entry,
      undefined,
    )
  }
  for (const create_time of [undefined, null, '', ' ', 0, -1, 1.5, '1', moment, 1, NaN]) {
    assert.equal(check(true, true, wecomFrame({ create_time })).entry, undefined)
  }
  for (const body of [
    { ...neither.body, corpid: 'another' },
    { ...neither.body, createTime: 1 },
    { ...neither.body, from: { userid: 'chen', corpId: 'another' } },
    { ...neither.body, from: { userid: 'unauthorized' } },
  ])
    assert.equal(check(true, true, { ...neither, body }).entry, undefined)
})

test('enforce the authenticated session start, five-minute window and one-minute skew in all modes', (t) => {
  const { project } = fixture(t, { wecom: compat })
  const seconds = (n: number) => wecomFrame({ create_time: moment / 1000 + n })
  assert.equal(read(project, seconds(-31)).check, 'expired')
  assert.equal(read(project, seconds(-30)).check, 'accepted')
  assert.equal(read(project, seconds(-301), moment - 900_000).check, 'expired')
  assert.equal(read(project, seconds(-300), moment - 900_000).check, 'accepted')
  assert.equal(read(project, seconds(60)).check, 'accepted')
  assert.equal(read(project, seconds(61)).check, 'expired')
  for (const auth of [0, NaN, moment + 1])
    assert.equal(read(project, seconds(0), auth).check, 'failed')
  for (const invalid of [NaN, Number.MAX_SAFE_INTEGER])
    assert.equal(read(project, seconds(0), moment, invalid).check, 'failed')
})

test('the first receipt wins across repeated deliveries and chat changes without saving routing material', (t) => {
  const { project, store, member } = fixture(t, { wecom })
  const ctx = { store, project, member: member('product') }
  const take = (raw: unknown, p = project) => {
    const entry = read(p, raw).entry
    assert.ok(entry)
    const result = receiveChat(store, p, entry)
    assert.ok(result)
    return { ...result, row: store.get(p.id, 'intake', result.id) }
  }
  const first = take(wecomFrame())
  assert.equal(first.duplicate, false)
  const prior = first.row
  assert.equal(prior.state, 'pending')
  assert.equal(prior.author, 'chen')
  assert.equal(prior.origin, '群聊 · #' + prior.conversation!.slice(0, 8))
  assert.equal(store.history('ONE')[0]?.actor.id, 'channel:wecom')
  assert.doesNotMatch(
    JSON.stringify([prior, store.history('ONE')]),
    /aibot_test|ww_example|wr_orders|private_header|ignored quote|temporary|WECOM_TEST|test-only/,
  )
  const duplicate = take(
    wecomFrame({ chatid: 'wr_stock', from: sender('lin'), text: { content: 'changed' } }),
  )
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(duplicate.row, prior)
  assert.equal(store.history('ONE').length, 1)
  const same = take(wecomFrame({ msgid: 'two', from: sender('luo') })).row
  assert.equal(same.conversation, prior.conversation)
  const otherGroup = take(
    wecomFrame({ msgid: 'three', chatid: 'wr_stock', from: sender('lin') }),
  ).row
  assert.notEqual(otherGroup.conversation, prior.conversation)
  const direct = take(wecomDirect()).row
  assert.notEqual(direct.conversation, otherGroup.conversation)
  assert.notEqual(direct.conversation, take(wecomDirect('mei', 'mei')).row.conversation)
  const another = { ...project, id: 'TWO' }
  const other = take(wecomFrame(), another)
  assert.notEqual(other.id, first.id)
  assert.notEqual(other.row.conversation, prior.conversation)
  const botId = 'aibot_replacement'
  const replaced = take(wecomFrame({ aibotid: botId }), {
    ...project,
    wecom: { ...project.wecom!, botId },
  })
  assert.notEqual(replaced.id, first.id)
  assert.notEqual(replaced.row.conversation, prior.conversation)
  assert.equal(
    page(ctx, pageQuery.parse({ kind: 'intake', scope: 'pending', source: 'wecom' })).total,
    6,
  )
  assert.equal(
    page(
      ctx,
      pageQuery.parse({
        kind: 'intake',
        scope: 'pending',
        source: 'wecom',
        conversation: prior.conversation,
      }),
    ).total,
    2,
  )
  for (const kind of [
    'requirement',
    'run',
    'replyThread',
    'replyAddress',
    'sourceReply',
    'intakeDraft',
    'delivery',
  ] as const)
    assert.equal(store.count('ONE', kind), 0)
  store.atomic(() =>
    triage(ctx, { type: 'requirement.create', items: [first.id, same.id], value: sampleBrief }),
  )
  const replay = take(wecomFrame())
  assert.equal(replay.duplicate, true)
  assert.equal(replay.row.state, 'linked')
  assert.deepEqual(replay.row.wecom, prior.wecom)
  assert.equal(store.count('ONE', 'replyAddress'), 0)
})

test('a stale or removed policy cannot write an already parsed callback, and old user IDs remain valid', (t) => {
  const { store, project } = fixture(t, { wecom })
  const entry = read(project, wecomFrame()).entry!
  const next = { ...project, wecom: { ...project.wecom!, secret: 'ROTATED_KEY' } }
  assert.throws(() => receiveChat(store, next, entry))
  assert.throws(() => receiveChat(store, { ...project, wecom: undefined }, entry))
  assert.throws(() => receiveChat(store, project, { ...entry, author: 'someone' }))
  assert.throws(() => receiveChat(store, project, { ...entry, externalId: 'substituted' }))
  assert.throws(() => store.atomic(() => receive(store, 'ONE', entry)))
  assert.equal(store.count('ONE', 'intake'), 0)
  const base = settings()
  const users = [...base.users, { id: 'channel-wecom', key: 'EXISTING_ACCOUNT' }]
  assert.ok(loadConfig({ ...base, users }, testKey))
  assert.throws(() =>
    loadConfig({ ...base, users: [...base.users, { id: 'channel:wecom', key: 'ALIAS' }] }, testKey),
  )
})

test('approved intake subscriptions see metadata only and reviewed drafting sends only selected text', async (t) => {
  const { store, config, project, member } = fixture(t, {
    wecom,
    bot: { provider: 'enterprise', url: 'https://draft.team.example/intake', key: 'DRAFT_SECRET' },
    subscriptions: [
      {
        id: 'events',
        name: 'Example',
        events: ['intake'],
        url: 'https://plugin.example/events',
        signingKey: 'EVENT_SIGN',
      },
    ],
  })
  new Plugins(config, store)
  const item = read(project, wecomFrame()).entry!
  const receipt = receiveChat(store, project, item)!
  const events = store.list('ONE', 'delivery')
  assert.equal(events.length, 1)
  assert.equal(events[0]!.event.type, 'intake.received')
  assert.doesNotMatch(
    JSON.stringify(events),
    /aibot_test|ww_example|wr_orders|WECOM_TEST|private_header|temporary|CAIQ16|门店|chen/,
  )
  assert.equal(store.count('ONE', 'intakeDraft'), 0)
  const ctx = { store, project, member: member('product') }
  const request = randomUUID(),
    items = [receipt.id]
  const calls: unknown[] = []
  const send: typeof fetch = async (_, init) => {
    const raw = JSON.parse(String(init?.body))
    calls.push(raw)
    return Response.json({
      format: raw.format,
      request: raw.request,
      draft: { title: '门店退款', description: '报表筛选', criteria: ['可选品类'], questions: [] },
    })
  }
  await assert.rejects(draftFromIntake(ctx, config, { items }, send))
  assert.equal(calls.length, 0)
  await draftFromIntake(
    ctx,
    config,
    { items, request, versions: [1], target: draftTarget(project)!.revision },
    send,
  )
  assert.deepEqual(calls, [
    { format: 'io.vibeone.intake-draft.v1', request, messages: [item.text] },
  ])
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'replyAddress'), 0)
})
