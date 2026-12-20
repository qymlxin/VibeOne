import {
  AppRuntime,
  type AppRegistration,
  type AppDefinition,
} from '../../../packages/plugin-sdk/src/app.ts'
import type { Json } from '../../../packages/plugin-sdk/src/protocol.ts'
import type { Requirement } from '../../../packages/contracts/model.ts'
import { acceptanceProgress } from '../../../packages/contracts/model.ts'
import { createElement, type ReactNode } from 'react'
import { reviewer } from './reviewer.ts'
import { createRegistry } from './core.ts'
export type Settings = Record<string, string | boolean>
type Contribution = { id: string; title: string }
export interface Bundle {
  digest: string
  manifest: {
    id: string
    name: string
    version: string
    description?: string
    author?: string
    permissions: string[]
    panels: Contribution[]
    commands?: Contribution[]
    config?: Record<
      string,
      { type: 'string' | 'boolean'; title: string; default: string | boolean }
    >
  }
}
export interface Entry {
  id: string
  generation: number
  enabled: boolean
  installed?: Bundle
  candidate?: Bundle
  config: Settings
}
export type Change = 'install' | 'update' | 'enable' | 'disable' | 'configure' | 'uninstall'
type Active = { entry: Entry; registration: AppRegistration }

async function load(bundle: Bundle): Promise<AppDefinition> {
  if (!/^[a-f0-9]{64}$/.test(bundle.digest)) throw Error('无效的包摘要')
  const url = '/extensions/' + bundle.digest + '/app.mjs'
  let timer: number | undefined
  try {
    const module = await Promise.race([
      import(/* @vite-ignore */ url),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error('插件加载超时')), 8000)
      }),
    ])
    return module.default
  } finally {
    window.clearTimeout(timer)
  }
}

// The host lasts for one signed-in project, independent of the current tab.
// The server issues durable generations. Rust also fences failed, uncommitted
// attempts locally so a delayed callback can never replace newer work.
export class ProjectHost {
  private readonly runtime: AppRuntime
  private registry?: ReturnType<typeof createRegistry>
  private readonly active = new Map<string, Active>()
  private readonly listeners = new Set<() => void>()
  private readonly changed = new Set<() => void>()
  private view: Active[] = []
  private queue = Promise.resolve()
  private closed = false
  private current: Json = null
  readonly notify: (text: string) => void
  readonly project: string
  constructor(project: string, notify: (text: string) => void) {
    this.project = project
    this.notify = notify
    this.runtime = new AppRuntime(() => {
      if (!this.closed) notify('插件清理或事件处理失败')
    })
  }
  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  readonly snapshot = () => this.view
  private publish() {
    this.view = [...this.active.values()]
    this.listeners.forEach((fn) => fn())
  }
  select(item?: Requirement) {
    this.current = item
      ? {
          id: item.id,
          stage: item.stage,
          version: item.version,
          total: item.tasks.length,
          tasks: item.tasks.map(({ id, status, dependencies }) => ({ id, status, dependencies })),
          completed: item.tasks.filter((t) => t.status === 'done').length,
          criteria: item.criteria.length,
          passed: acceptanceProgress(item).passed,
        }
      : null
    this.changed.forEach((fn) => {
      try {
        fn()
      } catch {
        this.notify('插件未能刷新当前需求')
      }
    })
    this.runtime.emit('requirement.changed', structuredClone(this.current))
  }
  private schedule(fn: () => Promise<void>) {
    const task = this.queue.then(async () => {
      if (!this.closed) await fn()
    })
    this.queue = task.catch(() => {})
    return task
  }
  private async remove(id: string) {
    if (!this.active.has(id)) return
    const registry = await this.registry!
    registry.disable(id, registry.active(id))
    this.active.delete(id)
    this.publish()
    void this.runtime.unload(id).catch(() => this.notify('插件清理失败'))
  }
  private async activate(next: Entry, commit?: () => Promise<void>) {
    const { id, generation, installed } = next
    if (!installed) throw Error('缺少插件包')
    const m = installed.manifest
    if (this.active.get(id)?.entry.generation === generation && !commit) return
    const review = m.permissions.length === 2 && m.permissions[1] === 'review.assist'
    if (
      m.id !== id ||
      (!review && m.permissions.length !== 1) ||
      m.permissions[0] !== 'workspace.read'
    )
      throw Error('不支持该插件权限')
    const registry = await (this.registry ??= createRegistry())
    const local = Math.max(generation, registry.highest(id) + 1)
    registry.prepare(id, id, local)
    let candidate: AppRegistration | undefined
    let live = false
    try {
      const definition = await load(installed)
      if (this.closed) throw Error('项目已关闭')
      const panels = m.panels.map((p) => ({ ...p, kind: 'app.panel' }))
      const commands = (m.commands ?? []).map((c) => ({ ...c, kind: 'app.command' }))
      const current = () => !this.closed && live && registry.active(id) === local
      candidate = await this.runtime.prepare(
        { pluginId: id, generation, version: m.version },
        definition,
        {
          workbench: {
            snapshot: () => (current() ? structuredClone(this.current) : null),
            subscribe: (fn) => {
              const handler = () => {
                if (current()) fn()
              }
              this.changed.add(handler)
              return () => {
                this.changed.delete(handler)
              }
            },
          },
          ui: {
            element: (tag, props, ...children) =>
              createElement(tag, props, ...(children as ReactNode[])),
            refresh: () => {
              if (current()) this.publish()
            },
            notify: (text) => {
              if (current()) this.notify(String(text).slice(0, 240))
            },
            getTheme: () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'),
          },
          invokeWorker: review
            ? reviewer(this.project, () => (current() ? this.current : null))
            : async () => {
                throw Error('该插件没有工作进程权限')
              },
        },
        [...panels, ...commands],
        next.config,
        5000,
      )
      if (panels.length !== candidate.panels.size || commands.length !== candidate.commands.size)
        throw Error('已声明的面板或命令未完成注册')
      if (this.closed) throw Error('项目已关闭')
      await commit?.()
      if (this.closed || !next.enabled) {
        registry.abort(id, local)
        void candidate.scope.dispose().catch(() => this.notify('插件清理失败'))
        return
      }
      registry.commit(id, local)
      this.runtime.publish(candidate)
      live = true
      this.active.set(id, { entry: next, registration: candidate })
      if (this.current) this.runtime.emit('requirement.changed', structuredClone(this.current))
      this.publish()
    } catch (e) {
      if (registry.active(id) !== local) {
        try {
          registry.abort(id, local)
        } catch {
          /* Already aborted while closing. */
        }
        void candidate?.scope.dispose().catch(() => {})
      }
      if (e instanceof Error && e.message === 'App activation timed out')
        throw Error('插件激活超时，未应用更改')
      if (e instanceof Error && /^(Undeclared|Invalid or duplicate)/.test(e.message))
        throw Error('插件注册与声明不一致，未应用更改')
      throw e
    }
  }
  sync(entries: Entry[]) {
    return this.schedule(async () => {
      const enabled = new Set(entries.filter((e) => e.enabled).map((e) => e.id))
      for (const id of this.active.keys()) if (!enabled.has(id)) await this.remove(id)
      for (const entry of entries) {
        if (
          !entry.enabled ||
          (this.active.get(entry.id)?.entry.generation ?? 0) >= entry.generation
        )
          continue
        try {
          await this.activate(entry)
        } catch {
          if (!this.closed) this.notify('插件加载失败 · ' + entry.id)
        }
      }
    })
  }
  change(entry: Entry, action: Change, config: Settings, commit: () => Promise<void>) {
    return this.schedule(async () => {
      if (action === 'disable' || action === 'uninstall') {
        await commit()
        await this.remove(entry.id)
        return
      }
      const replace = action === 'install' || action === 'update'
      const next = {
        ...entry,
        installed: replace ? entry.candidate : entry.installed,
        enabled: action === 'install' || action === 'enable' || entry.enabled,
        generation: entry.generation + 1,
        config: action === 'enable' ? entry.config : config,
      }
      await this.activate(next, commit)
    })
  }
  close() {
    this.closed = true
    this.current = null
    this.changed.clear()
    this.listeners.clear()
    for (const id of this.active.keys()) void this.runtime.unload(id).catch(() => {})
    this.active.clear()
    this.view = []
  }
}
