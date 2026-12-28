import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig } from '../apps/server/config.ts'
import { fixture, settings, testKey } from './fixtures.ts'
import { moment, wecom, wecomFrame } from './wecom-fixture.ts'
import { ChatConnections, receiveChat, type Connection } from '../apps/server/chat.ts'
import { readiness } from '../apps/server/readiness.ts'
import { createServer } from '../apps/server/server.ts'
import { Runs } from '../apps/server/runs.ts'
import { workspace } from '../apps/server/views.ts'
import { wecomMessage } from '../apps/server/wecom-message.ts'

test('readiness separates live chat state from receipts under the active policy in the last seven days', (t) => {
  let now = moment,
    state: Connection = 'connected'
  const { store, project, member, config } = fixture(
    t,
    { wecom, github: undefined, intakeKey: undefined },
    () => new Date(now).toISOString(),
  )
  const ctx = { store, project, member: member('admin') }
  const signal = () => {
    const report = readiness(ctx, {
      config,
      demo: false,
      origin: 'https://app.internal',
      runs: new Runs(store),
      chat: {
        status: (p, channel) => {
          assert.equal(p, project.id)
          assert.equal(channel, 'wecom')
          return state
        },
      },
    })
    assert.doesNotMatch(
      JSON.stringify(report),
      /aibot_|ww_example|WECOM_TEST|wr_orders|chen|private_header|门店/,
    )
    const check = (id: string) => report.checks.find((x) => x.id === id)!
    return { sources: check('sources'), chat: check('chat') }
  }
  assert.deepEqual(signal().chat, { id: 'chat', status: 'verified', count: 1, total: 1 })
  const other = { ...project, id: 'TWO' }
  receiveChat(store, other, wecomMessage(other, wecomFrame(), now, now).entry!)
  assert.deepEqual(signal().sources, { id: 'sources', status: 'pending', count: 0, total: 1 })
  const take = (next: string) =>
    receiveChat(
      store,
      project,
      wecomMessage(project, wecomFrame({ msgid: next }, now), now, now).entry!,
    )
  take('first')
  assert.equal(signal().sources.status, 'verified')
  state = 'disconnected'
  assert.equal(signal().sources.status, 'verified')
  assert.equal(signal().chat.status, 'blocked')
  state = 'connected'
  const original = project.wecom!
  for (const update of [
    { botId: 'another_bot' },
    { corpId: 'another_company' },
    { groups: [wecom.groups[0]!] },
    { directUsers: ['different'] },
    { secret: 'CHANGED_REFERENCE' },
    { allowMissingTime: true },
    { allowMissingCorp: true },
  ]) {
    project.wecom = { ...original, ...update }
    assert.equal(signal().sources.status, 'pending')
  }
  assert.equal(take('first')?.duplicate, true)
  assert.equal(signal().sources.status, 'pending')
  take('current')
  assert.equal(signal().sources.status, 'verified')
  now += 7 * 86400000
  assert.equal(signal().sources.status, 'verified')
  now++
  assert.equal(signal().sources.status, 'pending')
  delete project.wecom
  assert.equal(signal().sources.status, 'unused')
  assert.equal(signal().chat.status, 'unused')
})

test('only an administrator sees the latest check and no workspace carries callback identity material', (t) => {
  const { store, project, member } = fixture(t, { wecom })
  const chat = new ChatConnections()
  const runs = new Runs(store)
  const read = (role: Parameters<typeof member>[0]) => {
    const view = workspace({ store, project, member: member(role) }, runs, chat)
    assert.doesNotMatch(
      JSON.stringify(view),
      /aibot_test|ww_example|wr_orders|chen|WECOM_TEST|test-only|private_header/,
    )
    return view.integrations.find((x) => x.id === 'wecom')!
  }
  assert.equal(read('admin').status, 'configured')
  chat.status = () => 'connected'
  chat.wecomCheck = () => 'missingCorp'
  assert.equal(read('admin').wecomCheck, 'missingCorp')
  for (const role of ['product', 'operator', 'developer', 'reviewer', 'viewer'] as const) {
    const item = read(role)
    assert.equal(item.status, 'connected')
    assert.equal(Object.hasOwn(item, 'wecomCheck'), false)
  }
  delete project.wecom
  assert.equal(read('admin').status, 'disabled')
  assert.equal(Object.hasOwn(read('admin'), 'wecomCheck'), false)
})

test('the authenticated inbox API keeps WeCom evidence project-scoped and exposes no WeCom HTTP receiver', async (t) => {
  const { store, project, member } = fixture(t, { wecom })
  const config = loadConfig(
    {
      users: settings().users,
      projects: [
        project,
        {
          id: 'TWO',
          name: 'Separate',
          members: [member('admin')],
          wecom: { ...wecom, botId: 'aibot_other', secret: 'SECOND_BOT' },
        },
      ],
    },
    testKey,
  )
  const other = config.projects[1]!
  const second = wecomMessage(
    other,
    wecomFrame({ aibotid: 'aibot_other', text: { content: 'only in TWO' } }),
    moment,
    moment,
  )
  receiveChat(store, other, second.entry!)
  const item = wecomMessage(project, wecomFrame(), moment, moment)
  receiveChat(store, project, item.entry!)
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const headers = { host: 'work.example', authorization: 'Bearer ' + testKey('USER_VIEWER') }
  const url = '/api/projects/ONE/queue?kind=intake&source=wecom'
  const res = await app.inject({ url, headers })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json().items[0].wecom, item.entry?.wecom)
  assert.doesNotMatch(
    res.body,
    /aibot_test|ww_example|wr_orders|private_header|ignored quote|temporary|test-only/,
  )
  const another = url.replace('ONE', 'TWO')
  assert.doesNotMatch(res.body, /only in TWO/)
  assert.equal((await app.inject({ url: another, headers })).statusCode, 404)
  const authorized = await app.inject({
    url: another,
    headers: { ...headers, authorization: 'Bearer ' + testKey('USER_ADMIN') },
  })
  assert.equal(authorized.statusCode, 200)
  assert.equal(authorized.json().items[0].text, 'only in TWO')
  assert.equal(
    (
      await app.inject({
        url: '/api/hooks/ONE/wecom',
        method: 'POST',
        headers,
        payload: wecomFrame(),
      })
    ).statusCode,
    404,
  )
  assert.equal(store.count('ONE', 'intake'), 1)
})
