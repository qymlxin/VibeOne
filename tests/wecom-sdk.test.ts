// The real official client connects only to a private loopback peer with synthetic credentials.
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { once, type EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { MessageHandler, WSClient } from '@wecom/aibot-node-sdk'
import { ChatConnections, receiveChat } from '../apps/server/chat.ts'
import { subscribeWecom, wecomOptions } from '../apps/server/wecom.ts'
import { fixture, testKey } from './fixtures.ts'
import { moment, wecom, wecomFrame, wecomDirect } from './wecom-fixture.ts'

// Use the locked SDK dependency only as a mock server. Production constructs no raw socket.
interface Peer extends EventEmitter {
  send(body: string): void
  terminate(): void
}
interface Server extends EventEmitter {
  address(): { port: number }
  close(done: () => void): void
}
const { WebSocketServer } = createRequire(import.meta.resolve('@wecom/aibot-node-sdk'))('ws') as {
  WebSocketServer: new (options: { host: string; port: number }) => Server
}

async function until(ok: () => boolean) {
  const limit = Date.now() + 5000
  while (!ok()) {
    if (Date.now() > limit) assert.fail('Local WeCom rehearsal did not reach the expected state')
    await delay(5)
  }
}
async function setup(t: TestContext, options: { failWrite?: boolean; limited?: boolean } = {}) {
  let now = moment
  const { store, project, config } = fixture(
    t,
    { wecom: { ...wecom, allowMissingCorp: !!options.limited } },
    () => new Date(now).toISOString(),
  )
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const commands: string[] = []
  const sockets: Peer[] = []
  const subscriptions: {
    ok: boolean
    send: (data: unknown) => void
    auth: (accept?: boolean) => void
  }[] = []
  server.on('connection', (socket: Peer) => {
    sockets.push(socket)
    const send = (data: unknown) => socket.send(JSON.stringify(data))
    socket.on('message', (data: Buffer) => {
      const { cmd, headers, body } = JSON.parse(data.toString())
      commands.push(cmd)
      if (cmd === 'ping') send({ headers, errcode: 0, errmsg: 'ok' })
      if (cmd !== 'aibot_subscribe') return
      subscriptions.push({
        ok: body.bot_id === wecom.botId && body.secret === testKey(wecom.secret),
        send,
        auth: (accept = true) =>
          send({
            headers,
            errcode: accept ? 0 : 40001,
            errmsg: accept ? 'ok' : 'private_provider_error',
          }),
      })
    })
  })
  await once(server, 'listening')
  let close: (() => void) | undefined
  t.after(async () => {
    close?.()
    for (const socket of sockets) socket.terminate()
    await new Promise<void>((resolve) => server.close(resolve))
    assert.ok(commands.every((cmd) => cmd === 'aibot_subscribe' || cmd === 'ping'))
  })
  const real = wecomOptions(project, config)
  assert.equal(real.wsUrl, undefined)
  assert.equal(real.maxAuthFailureAttempts, 0)
  assert.equal(real.maxReconnectAttempts, 10)
  assert.deepEqual(real.wsOptions, {
    maxPayload: 262144,
    handshakeTimeout: 12000,
    perMessageDeflate: false,
    followRedirects: false,
    rejectUnauthorized: true,
  })
  const client = new WSClient({
    ...real,
    wsUrl: 'ws://127.0.0.1:' + server.address().port,
    reconnectInterval: 10,
    heartbeatInterval: 100,
  })
  const listener = subscribeWecom(
    client,
    project,
    (entry) => {
      if (options.failWrite) throw new Error('private_storage_error')
      return receiveChat(store, project, entry)
    },
    () => now,
  )
  close = listener.close
  const subscription = async (index = 0) => {
    await until(() => subscriptions.length > index)
    const current = subscriptions[index]!
    assert.equal(current.ok, true)
    return current
  }
  const status = (next: string) => until(() => listener.status() === next)
  const check = (next: string) => until(() => listener.check() === next)
  const verifyLate = () => {
    client.emit('authenticated')
    new MessageHandler(real.logger!).handleFrame(wecomFrame({ msgid: 'late' }, now), client)
  }
  return {
    store,
    listener,
    client,
    project,
    subscription,
    status,
    check,
    sockets,
    commands,
    verifyLate,
    advance: () => (now += 120000),
  }
}

test('official WSClient authenticates before text intake and sends only subscription and heartbeat frames', async (t) => {
  const { store, subscription, commands, listener, check, verifyLate } = await setup(t, {
    limited: true,
  })
  const peer = await subscription()
  assert.equal(listener.status(), 'starting')
  peer.send(wecomFrame({ msgid: 'before_auth' }))
  peer.auth()
  await check('ready')
  assert.equal(listener.status(), 'connected')
  assert.equal(store.count('ONE', 'intake'), 0)
  peer.send(wecomFrame({ msgtype: 'image' }))
  peer.send(wecomFrame({ from: { userid: 'unknown' } }))
  await check('identity')
  assert.equal(store.count('ONE', 'intake'), 0)
  peer.send(wecomFrame())
  await check('accepted')
  peer.send(wecomFrame({ text: { content: 'changed' } }))
  await check('duplicate')
  const original = store.list('ONE', 'intake')[0]!
  assert.equal(original.text, '门店需要在退款报表中按品类筛选订单。')
  const direct = wecomDirect()
  delete direct.body.create_time
  peer.send(direct)
  await check('missingTime')
  peer.send(wecomFrame({ msgid: 'limited', from: { userid: 'chen' } }))
  await check('limited')
  await until(() => commands.includes('ping'))
  listener.close()
  listener.close()
  verifyLate()
  assert.equal(listener.status(), 'disabled')
  assert.equal(store.count('ONE', 'intake'), 2)
  assert.equal(store.count('ONE', 'replyAddress'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
})

test('network reconnection requires fresh authentication and a new time window', async (t) => {
  const { subscription, sockets, store, advance, check, listener } = await setup(t)
  const first = await subscription()
  first.auth()
  await check('ready')
  first.send(wecomFrame())
  await check('accepted')
  const later = advance()
  sockets[0]!.terminate()
  const next = await subscription(1)
  assert.equal(listener.status(), 'starting')
  next.send(wecomFrame({ msgid: 'not_authenticated' }, later))
  next.auth()
  next.send(wecomFrame({ msgid: 'before_reconnect' }))
  await check('expired')
  next.send(wecomFrame({}, later))
  await check('duplicate')
  assert.equal(store.count('ONE', 'intake'), 1)
  next.send(wecomDirect('lin', 'after_reconnect', later))
  await check('accepted')
  assert.equal(store.count('ONE', 'intake'), 2)
})

test('revoked credentials close intake without repeated authentication attempts or provider details', async (t) => {
  const { subscription, sockets, store, status, listener, client, verifyLate } = await setup(t)
  const first = await subscription()
  first.auth()
  await status('connected')
  sockets[0]!.terminate()
  const next = await subscription(1)
  next.auth(false)
  await until(() => listener.status() === 'failed' && !client.isConnected)
  await delay(75)
  verifyLate()
  assert.equal(listener.status(), 'failed')
  assert.equal(listener.check(), 'failed')
  assert.equal(sockets.length, 2)
  assert.equal(store.count('ONE', 'intake'), 0)
  assert.deepEqual(store.history('ONE'), [])
})

test('a replacement session event ends intake permanently, including delayed SDK callbacks', async (t) => {
  const { subscription, sockets, store, status, listener, verifyLate } = await setup(t)
  const peer = await subscription()
  peer.auth()
  await status('connected')
  peer.send({
    cmd: 'aibot_event_callback',
    headers: { req_id: 'replacement' },
    body: { aibotid: wecom.botId, msgtype: 'event', event: { eventtype: 'disconnected_event' } },
  })
  await status('disconnected')
  await delay(75)
  verifyLate()
  assert.equal(listener.status(), 'disconnected')
  assert.equal(sockets.length, 1)
  assert.equal(store.count('ONE', 'intake'), 0)
})

test('socket errors close the receipt gate immediately, including a late auth event', async (t) => {
  const { subscription, store, status, listener, client, verifyLate } = await setup(t)
  const peer = await subscription()
  peer.auth()
  await status('connected')
  client.emit('error', new Error('private_provider_error'))
  assert.equal(listener.status(), 'failed')
  verifyLate()
  assert.equal(store.count('ONE', 'intake'), 0)
})

test('chat registry keeps setup failures local and disposes the project entry', async (t) => {
  const { store, config } = fixture(t, { wecom })
  const chat = new ChatConnections()
  const missing = {
    ...config,
    secret: () => {
      throw Error('private_setup_error')
    },
  }
  await chat.start(missing, store)
  assert.equal(chat.status('ONE', 'wecom'), 'failed')
  assert.equal(chat.wecomCheck('ONE'), 'failed')
  assert.equal(chat.status('OTHER', 'wecom'), 'disabled')
  assert.equal(chat.wecomCheck('OTHER'), undefined)
  await chat.close()
  assert.equal(chat.status('ONE', 'wecom'), 'disabled')
  assert.equal(chat.wecomCheck('ONE'), undefined)
  await chat.start(missing, store)
  assert.equal(chat.status('ONE', 'wecom'), 'disabled')
})

test('an unanswered subscription expires without granting access', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listener, subscription, store, verifyLate } = await setup(t)
  await subscription()
  t.mock.timers.tick(15001)
  verifyLate()
  assert.equal(listener.status(), 'failed')
  assert.equal(store.count('ONE', 'intake'), 0)
})

test('shutdown while waiting for authentication denies a late callback', async (t) => {
  const { listener, subscription, store, verifyLate } = await setup(t)
  await subscription()
  listener.close()
  verifyLate()
  assert.equal(listener.status(), 'disabled')
  assert.equal(store.count('ONE', 'intake'), 0)
})

for (const cause of ['rotation', 'removal', 'write error']) {
  test('stop the authenticated WeCom listener on ' + cause, async (t) => {
    const { subscription, status, store, listener, project, verifyLate } = await setup(t, {
      failWrite: cause === 'write error',
    })
    const peer = await subscription()
    peer.auth()
    await status('connected')
    if (cause === 'rotation') project.wecom!.secret = 'REPLACED'
    if (cause === 'removal') delete project.wecom
    peer.send(wecomFrame())
    await status('failed')
    verifyLate()
    assert.equal(listener.check(), 'failed')
    assert.equal(store.count('ONE', 'intake'), 0)
    assert.deepEqual(store.history('ONE'), [])
  })
}
