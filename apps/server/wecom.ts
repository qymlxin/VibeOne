import {
  WSAuthFailureError,
  WSClient,
  WSReconnectExhaustedError,
  type WSClientOptions,
} from '@wecom/aibot-node-sdk'
import type { WecomCheck } from '../../packages/contracts/wecom.ts'
import type { Connection } from './chat.ts'
import type { Config, Project } from './config.ts'
import type { Incoming } from './intake.ts'
import { wecomMessage, wecomPolicy } from './wecom-message.ts'

type Ingest = (entry: Incoming) => { duplicate: boolean } | undefined
type Clock = () => number
const discard = () => {}

// No configurable transport or endpoint. SDK debug output includes full callback bodies.
export function wecomOptions(project: Project, config: Config): WSClientOptions {
  const { botId, secret } = project.wecom!
  return {
    botId,
    secret: config.secret(secret),
    maxAuthFailureAttempts: 0,
    maxReconnectAttempts: 10,
    wsOptions: {
      maxPayload: 262144,
      handshakeTimeout: 12000,
      perMessageDeflate: false,
      followRedirects: false,
      rejectUnauthorized: true,
    },
    logger: { debug: discard, info: discard, warn: discard, error: discard },
  }
}

export function connectWecom(project: Project, config: Config, ingest: Ingest, clock: Clock) {
  return subscribeWecom(new WSClient(wecomOptions(project, config)), project, ingest, clock)
}

// One SDK client owns the connection, heartbeat and network retries. Never open the
// receipt gate from a socket connection alone or from a late authentication event.
export function subscribeWecom(client: WSClient, project: Project, ingest: Ingest, clock: Clock) {
  const policy = wecomPolicy(project)
  let state: Connection = 'starting'
  let check: WecomCheck | undefined
  let authenticated: number | undefined
  let timeout: NodeJS.Timeout | undefined
  let closed = false

  function pause(next: Connection) {
    clearTimeout(timeout)
    timeout = undefined
    authenticated = undefined
    state = next
    check = next === 'failed' || next === 'disconnected' ? 'failed' : undefined
  }
  function stop(next: Connection) {
    if (closed) return
    closed = true
    pause(next)
    client.disconnect()
  }
  function current() {
    if (!policy || policy !== wecomPolicy(project)) stop('failed')
    return !closed
  }
  client.on('connected', () => {
    if (!current()) return
    pause('starting')
    timeout = setTimeout(() => stop('failed'), 15000)
    timeout.unref()
  })
  client.on('authenticated', () => {
    if (!timeout || !client.isConnected || !current()) return
    clearTimeout(timeout)
    timeout = undefined
    authenticated = clock()
    state = 'connected'
    check = 'ready'
  })
  const lost = () => {
    if (!closed) pause('disconnected')
  }
  client.on('disconnected', lost)
  client.on('reconnecting', lost)
  client.on('event.disconnected_event', () => stop('disconnected'))
  client.on('error', (error) => {
    if (closed) return
    if (error instanceof WSAuthFailureError || error instanceof WSReconnectExhaustedError)
      stop('failed')
    else pause('failed')
  })
  client.on('message.text', (raw) => {
    if (authenticated === undefined || !client.isConnected || !current()) return
    try {
      const result = wecomMessage(project, raw, authenticated, clock())
      if (result.check === 'failed') return stop('failed')
      if (!result.entry) {
        check = result.check
        return
      }
      const saved = ingest(result.entry)
      if (!saved) return stop('failed')
      check = saved.duplicate ? 'duplicate' : result.check
    } catch {
      // A failed write cannot be reported as a receipt. Keep the cause out of diagnostics.
      stop('failed')
    }
  })
  try {
    if (current()) client.connect()
  } catch {
    stop('failed')
  }
  return {
    status: (): Connection =>
      state === 'connected' && !client.isConnected ? 'disconnected' : state,
    check: () => check,
    close: () => stop('disabled'),
  }
}
