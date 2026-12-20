import { chatChannels } from '../../packages/contracts/model.ts'
import type { WecomCheck } from '../../packages/contracts/wecom.ts'
import { Scope, Registry } from '../../packages/plugin-sdk/src/index.ts'
import { type Config, type Project } from './config.ts'
import type { Store } from './store.ts'
import { receiveVerified } from './return-address.ts'
import type { Incoming } from './intake.ts'
import { feishuDelivery, dingtalk } from './channels.ts'
import { directParent } from './feishu-direct.ts'
import { chatReplyId, receiveReply, type IncomingReply } from './reply-thread.ts'

type Delivery = Incoming | IncomingReply | null
export function receiveChat(store: Store, project: Project, entry: Delivery) {
  if (!entry) return
  return store.atomic(() => {
    if ('provider' in entry)
      return receiveReply(store, project, entry, (sourceId) =>
        directParent({ store, project }, sourceId, entry),
      )
    if (entry.source === 'feishu' && project.feishu && entry.chat) {
      // A delayed retry after disabling the option must not create another inbox item.
      const id = chatReplyId(project.id, project.feishu.appId, entry.chat.address, entry.externalId)
      if (store.find(project.id, 'sourceReply', id)) return { id, duplicate: true }
    }
    return receiveVerified(store, project, entry)
  })
}

export type Connection = 'disabled' | 'starting' | 'connected' | 'disconnected' | 'failed'
type Channel = (typeof chatChannels)[number]
type Client = { status: () => Connection; check?: () => WecomCheck | undefined }

export class ChatConnections {
  private readonly scope = new Scope()
  private readonly clients = new Registry<Client>()
  private closed = false
  constructor() {}

  status(project: string, channel: Channel): Connection {
    return this.clients.get(project + '/' + channel)?.status() ?? 'disabled'
  }
  wecomCheck(project: string) {
    const status = this.status(project, 'wecom')
    return status === 'failed' || status === 'disconnected'
      ? 'failed'
      : this.clients.get(project + '/wecom')?.check?.()
  }
  async start(config: Config, store: Store) {
    for (const project of config.projects)
      for (const channel of chatChannels) {
        if (this.closed) return
        if (!project[channel]) continue
        const key = project.id + '/' + channel
        const client: Client = { status: () => 'starting' }
        this.scope.add(this.clients.register(key, { instanceId: key, generation: 1 }, client))
        const ingest = (entry: Delivery) => {
          if (!this.closed) return receiveChat(store, project, entry)
        }
        try {
          if (channel === 'wecom') {
            const { connectWecom } = await import('./wecom.ts')
            if (this.closed) return
            const listener = connectWecom(project, config, ingest, () => Date.parse(store.now()))
            client.status = listener.status
            client.check = listener.check
            this.scope.add(listener.close)
            continue
          }
          client.status =
            channel === 'feishu'
              ? await this.lark(project, config, ingest)
              : await this.ding(project, config, ingest)
        } catch {
          client.status = () => 'failed'
        }
      }
  }
  private async lark(
    project: Project,
    config: Config,
    ingest: (v: Delivery) => void,
  ): Promise<() => Connection> {
    const { EventDispatcher, WSClient, LoggerLevel } = await import('@larksuiteoapi/node-sdk')
    const options = project.feishu!
    const client = new WSClient({
      appId: options.appId,
      appSecret: config.secret(options.secret),
      loggerLevel: LoggerLevel.fatal,
    })
    const eventDispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.fatal }).register({
      'im.message.receive_v1': async (data) => {
        ingest(feishuDelivery(data, options))
      },
    })
    let failed = false
    this.scope.add(() => client.close({ force: true }))
    void client.start({ eventDispatcher }).catch(() => {
      failed = true
    })
    return () => {
      const { state } = client.getConnectionStatus()
      return failed || state === 'failed'
        ? 'failed'
        : state === 'connected'
          ? 'connected'
          : state === 'reconnecting'
            ? 'disconnected'
            : 'starting'
    }
  }
  private async ding(
    project: Project,
    config: Config,
    ingest: (v: Incoming | null) => void,
  ): Promise<() => Connection> {
    const { DWClient, TOPIC_ROBOT } = await import('dingtalk-stream')
    const options = project.dingtalk!
    const client = new DWClient({
      clientId: options.appId,
      clientSecret: config.secret(options.secret),
      keepAlive: true,
      debug: false,
    })
    let failed = false
    client.registerCallbackListener(TOPIC_ROBOT, (msg) => {
      try {
        ingest(dingtalk(JSON.parse(msg.data), options.conversations))
        client.socketCallBackResponse(msg.headers.messageId, {})
        failed = false
      } catch {
        failed = true
      }
    })
    this.scope.add(() => client.disconnect())
    void client.connect().catch(() => {
      failed = true
    })
    return () => (failed ? 'failed' : client.connected ? 'connected' : 'disconnected')
  }
  async close() {
    this.closed = true
    await this.scope.dispose()
  }
}
