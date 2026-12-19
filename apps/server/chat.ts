import { Scope, Registry } from '../../packages/plugin-sdk/src/index.ts'
import { type Config, type Project } from './config.ts'
import type { Store } from './store.ts'
import { receiveVerified } from './return-address.ts'
import type { Incoming } from './intake.ts'
import { feishu, dingtalk } from './channels.ts'

export type Connection = 'disabled' | 'starting' | 'connected' | 'disconnected' | 'failed'
type Channel = 'feishu' | 'dingtalk'

export class ChatConnections {
  private readonly scope = new Scope()
  private readonly clients = new Registry<() => Connection>()
  private closed = false
  constructor() {}

  status(project: string, channel: Channel): Connection {
    return this.clients.get(project + '/' + channel)?.() ?? 'disabled'
  }
  async start(config: Config, store: Store) {
    for (const project of config.projects)
      for (const channel of ['feishu', 'dingtalk'] as const) {
        if (!project[channel]) continue
        const key = project.id + '/' + channel
        let status: () => Connection = () => 'starting'
        this.scope.add(
          this.clients.register(key, { instanceId: key, generation: 1 }, () => status()),
        )
        const ingest = (entry: Incoming | null) => {
          if (!this.closed && entry) store.atomic(() => receiveVerified(store, project, entry))
        }
        try {
          status =
            channel === 'feishu'
              ? await this.lark(project, config, ingest)
              : await this.ding(project, config, ingest)
        } catch {
          status = () => 'failed'
        }
      }
  }
  private async lark(
    project: Project,
    config: Config,
    ingest: (v: Incoming | null) => void,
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
        if (!data.app_id || data.app_id === options.appId)
          ingest(feishu(data, options.conversations))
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
