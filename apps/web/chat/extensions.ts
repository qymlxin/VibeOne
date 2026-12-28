import { createElement, type ReactNode } from 'react'
import {
  AppRuntime,
  type AppDefinition,
  type AppRegistration,
} from '../../../packages/plugin-sdk/src/app.ts'
import type { Json } from '../../../packages/plugin-sdk/src/protocol.ts'
import { createRegistry, moduleLoader } from '../shared/registry.ts'
import { catalog, type Bundle } from './catalog.ts'
import { localRequest, record } from './records.ts'
import { summary } from './summary.ts'
import type { Host } from './host.ts'
import type { Shortcut } from './shortcuts.ts'
import type { Drafts } from './composer.tsx'

const core = moduleLoader(
  new URL(
    '../../../crates/client-core/target/chat/wasm32-unknown-unknown/release/vibeone_client_core.wasm',
    import.meta.url,
  ),
)
type Invocation = {
  id: string
  selection?: string
  shortcut?: Shortcut
  commit?: () => void
  panel?: Panel
  insert?: Drafts['insert']
  abort: AbortController
}
type Live = { bundle: Bundle; registration: AppRegistration }
export type Panel = { id: string; key: string; params?: Record<string, Json> }
const label = (b: Bundle) => JSON.stringify(b)
function load(digest: string) {
  return new Promise<AppDefinition>((resolve, reject) => {
    // Staging wraps the standalone App in an IIFE. Only this exact script element receives the export.
    const script = document.createElement('script') as HTMLScriptElement & {
      chatDefinition?: AppDefinition
    }
    const timer = window.setTimeout(() => finish(false), 8000)
    function finish(ok: boolean) {
      clearTimeout(timer)
      script.remove()
      script.onload = script.onerror = null
      if (ok && script.chatDefinition) resolve(script.chatDefinition)
      else reject(Error('插件包加载失败，请检查摘要与部署文件。'))
    }
    script.integrity =
      'sha256-' + btoa(String.fromCharCode(...digest.match(/../g)!.map((v) => parseInt(v, 16))))
    script.src = '/assets/apps/' + digest + '.mjs'
    script.onload = () => finish(true)
    script.onerror = () => finish(false)
    document.head.appendChild(script)
  })
}

export class Extensions {
  private readonly runtime: AppRuntime
  private registry?: ReturnType<typeof createRegistry>
  private readonly current = new Map<string, Live>()
  private readonly notify: (s: string) => void
  private readonly project: string
  private readonly key: string
  private readonly drafts: Drafts
  private command?: Invocation
  private readonly user: string
  private readonly client: Host
  private closed = false
  private activity: Json = null
  private observers = new Set<() => void>()
  observe = (rows?: readonly { id: string; active: boolean }[]) => {
    if (this.closed || !rows) return
    this.activity = { sessions: rows.map(({ id, active }) => ({ id, active })) }
    for (const fn of this.observers) {
      try {
        fn()
      } catch {
        this.notify('插件未能读取执行状态')
      }
    }
  }
  private readonly listeners = new Set<() => void>()
  private state = {
    watching: false,
    apps: [] as Bundle[],
    active: [] as Live[],
    loading: false,
    error: '',
  }
  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  readonly snapshot = () => this.state
  constructor(
    project: string,
    user: string,
    drafts: Drafts,
    notify: (s: string) => void,
    client: Host,
  ) {
    this.user = user
    this.client = client
    this.project = project
    this.key = 'vo:apps:' + project + ':' + user + ':'
    this.notify = notify
    this.drafts = drafts
    this.runtime = new AppRuntime(() => {
      if (!this.closed) notify('插件清理失败')
    })
  }
  private update(patch: Partial<typeof this.state> = {}) {
    if (this.closed) return
    this.state = {
      ...this.state,
      ...patch,
      watching: this.observers.size > 0,
      active: [...this.current.values()],
    }
    this.listeners.forEach((f) => f())
  }
  private async change(action: () => Promise<void>) {
    if (this.closed || this.state.loading) return
    this.update({ loading: true, error: '' })
    try {
      await action()
    } catch {
      this.update({ error: '加载失败，请检查插件包及声明。已启用的版本仍可使用。' })
    } finally {
      this.update({ loading: false })
    }
  }
  async retained(id: string, revision?: string) {
    const eligible = () =>
      !this.closed &&
      !this.current.has(id) &&
      this.state.apps.some(
        (b) => b.manifest.id === id && b.manifest.permissions[0] === 'storage.local',
      )
    const value = await record(
      [this.project, this.user, id],
      eligible,
      revision ? { expected: revision, value: null } : undefined,
    )
    return {
      revision: value.revision,
      bytes:
        value.value === null ? 0 : new TextEncoder().encode(JSON.stringify(value.value)).length,
    }
  }
  private async activate(bundle: Bundle) {
    const { manifest: m } = bundle,
      id = m.id
    const registry = await (this.registry ??= createRegistry(core))
    if (this.closed) return
    const generation = registry.highest(id) + 1
    registry.prepare(id, id, generation)
    let candidate: AppRegistration | undefined
    const active = () => !this.closed && registry.active(id) === generation
    const invoking = () => active() && this.command?.id === id
    const insights = async (endpoint: string, body?: Json): Promise<Json> => {
      const handle = this.command
      if (endpoint !== 'insights.current' || body !== undefined || !handle || !invoking())
        throw Error('请从项目插件主动查询用量。')
      try {
        const raw = await this.client.resource(
          this.project,
          'insights',
          'current',
          handle.abort.signal,
        )
        if (this.command !== handle || !invoking()) throw Error()
        return summary.parse(raw)
      } catch {
        throw Error('项目汇总不可用，请检查权限和 Host 版本后重试。')
      }
    }
    try {
      const app = await load(bundle.digest)
      if (this.closed) throw Error()
      const declarations = [
        ...m.commands.map((c) => ({ ...c, kind: 'app.command' })),
        ...m.panels.map((p) => ({ ...p, kind: 'app.panel' })),
      ]
      candidate = await this.runtime.prepare(
        { pluginId: id, generation, version: m.version },
        app,
        {
          workbench: {
            request:
              m.permissions[0] === 'storage.local'
                ? localRequest([this.project, this.user, id], active)
                : m.permissions[0] === 'insights.read'
                  ? insights
                  : undefined,
            snapshot: () =>
              active() && m.permissions[0] === 'activity.read'
                ? structuredClone(this.activity)
                : invoking() && m.permissions[0] === 'selection.read' && this.command?.selection
                  ? { project: this.project, text: this.command.selection }
                  : null,
            subscribe: (listener) => {
              if (!active() || m.permissions[0] !== 'activity.read') return () => {}
              const invoke = () => {
                if (active()) listener()
              }
              this.observers.add(invoke)
              this.update()
              return () => {
                this.observers.delete(invoke)
                this.update()
              }
            },
          },
          composer:
            m.permissions[0] === 'composer.write'
              ? {
                  insertText: (text) => {
                    if (
                      invoking() &&
                      this.command?.insert &&
                      this.drafts.insert === this.command.insert &&
                      typeof text === 'string' &&
                      text.length <= 32000
                    ) {
                      const call = this.command
                      if (!call.shortcut) this.command.insert(text)
                      else {
                        if (call.commit) throw Error('一次只能替换一处。')
                        call.commit = call.shortcut.prepare(text)
                      }
                    } else throw Error('无法插入草稿，请检查长度与当前会话。')
                  },
                }
              : undefined,
          ui: {
            element: (tag, props, ...children) =>
              createElement(tag, props, ...(children as ReactNode[])),
            notify: (s) => {
              if (active()) this.notify(String(s).slice(0, 240))
            },
            openPanel: (key, params) => {
              if (invoking() && this.command && candidate?.panels.has(key))
                this.command.panel = { id, key, params }
            },
            getTheme: () =>
              document.documentElement.classList.contains('dark') ? 'dark' : 'light',
            refresh: () => {
              if (active()) this.update()
            },
          },
          invokeWorker: async () => {
            throw Error('无执行权限')
          },
        },
        declarations,
        {},
        5000,
      )
      if (
        this.closed ||
        candidate.commands.size !== m.commands.length ||
        candidate.panels.size !== m.panels.length
      )
        throw Error()
      registry.commit(id, generation)
      this.runtime.publish(candidate)
      this.current.set(id, { bundle, registration: candidate })
      try {
        localStorage.setItem(this.key + id, label(bundle))
      } catch {
        this.notify('仅在当前窗口启用')
      }
      this.update()
    } catch (error) {
      registry.abort(id, generation)
      void candidate?.scope.dispose().catch(() => {})
      throw error
    }
  }
  private async unload(id: string, forget: boolean) {
    const prior = this.current.get(id)
    if (prior) {
      const registry = await this.registry!
      registry.disable(id, prior.registration.identity.generation)
      if (this.command?.id === id) this.clearSelection()
      this.current.delete(id)
      void this.runtime.unload(id)
    }
    if (forget)
      try {
        localStorage.removeItem(this.key + id)
      } catch {
        this.notify('无法清除本地偏好')
      }
    this.update()
  }
  refresh = () =>
    this.change(async () => {
      const response = await fetch('/assets/apps/catalog.json', {
        cache: 'no-store',
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(6000),
      })
      if (!response.ok && response.status !== 404) throw Error()
      const data = response.ok ? catalog.parse(await response.json()) : { project: null, apps: [] }
      if (this.closed) return
      const apps = data.project && data.project !== this.project ? [] : data.apps
      this.update({ apps })
      for (const id of this.current.keys())
        if (!apps.some((a) => a.manifest.id === id)) await this.unload(id, true)
      for (const app of apps) {
        if (this.closed) return
        if (this.current.has(app.manifest.id)) continue
        let saved: string | null = null
        try {
          saved = localStorage.getItem(this.key + app.manifest.id)
        } catch {
          continue
        }
        if (saved === label(app))
          try {
            await this.activate(app)
          } catch {
            this.update({ error: '插件恢复失败，请检查部署后重试。' })
          }
      }
    })
  enable = (b: Bundle) => this.change(() => this.activate(b))
  disable = (id: string) => this.change(() => this.unload(id, true))
  async run(id: string, key: string, selection?: string, shortcut?: Shortcut) {
    const live = this.current.get(id),
      fn = live?.registration.commands.get(key)
    if (!live || !fn || this.command || this.closed) throw Error('插件未就绪')
    if (
      shortcut &&
      (shortcut.bundle !== live.bundle || live.bundle.manifest.permissions[0] !== 'composer.write')
    )
      throw Error('插件已变更，请重选。')
    const command: Invocation = {
      shortcut,
      abort: new AbortController(),
      id,
      selection,
      insert: this.drafts.insert,
    }
    this.command = command
    try {
      await fn()
      if (
        this.closed ||
        this.current.get(id) !== live ||
        this.command !== command ||
        command.abort.signal.aborted
      )
        throw Error('当前插件命令已取消。')
      // An exception or dismissal before completion cannot replace the trigger.
      command.commit?.()
      return command.panel
    } finally {
      command.abort.abort()
      if (this.command === command) this.command = undefined
    }
  }
  clearSelection() {
    this.command?.abort.abort()
    this.command = undefined
    this.runtime.emit('chat.commands.closed', null)
  }
  close() {
    this.closed = true
    for (const id of this.current.keys()) void this.runtime.unload(id)
    this.current.clear()
    this.observers.clear()
    this.activity = null
    this.listeners.clear()
    this.command?.abort.abort()
    this.command = undefined
  }
}
