import React, { useCallback, useEffect, useState, useRef } from 'react'
import { AppRuntime } from '../../../packages/plugin-sdk/src/app.ts'
import { catalog } from 'pinned-panels'
import { configuration } from './preferences.mjs'
import { FileActions } from './FileActions.jsx'

const streams = new Map()
export function deliver(id, event) {
  streams.get(id)?.(event)
}
export function request(state, name, endpoint, body) {
  return window.localPanel.call('request', state.epoch, name, state.current, endpoint, body)
}
function services({ epoch, current }, name, describe) {
  let latest = 0
  const listeners = new Set()
  const channels = new Set()
  let snapshot = { sessions: [{ workspace: current, id: current }] }
  const desktop = {
    available: true,
    streamChannel() {
      const events = { id: crypto.randomUUID() }
      streams.set(events.id, (event) => {
        if (name === 'browser') {
          const origin = event.state === 'loaded' ? URL.parse(event.url)?.origin : undefined
          describe((previous) => ({ origin, page: (previous?.page ?? 0) + (origin ? 1 : 0) }))
        }
        events.onmessage?.(event)
      })
      channels.add(events.id)
      return {
        events,
        dispose() {
          streams.delete(events.id)
          channels.delete(events.id)
        },
      }
    },
    invoke(action, args = {}) {
      const wire = { ...args }
      if (args.events) {
        if (!channels.has(args.events.id)) return Promise.reject(Error('通道已关闭'))
        wire.events = { id: args.events.id }
      }
      return window.localPanel.call('desktop', epoch, name, current, action, wire)
    },
  }
  return {
    value: {
      desktop,
      workbench: {
        snapshot: () => snapshot,
        subscribe: (cb) => {
          listeners.add(cb)
          return () => listeners.delete(cb)
        },
        request: async (endpoint, ...args) => {
          const selection = name === 'files' && endpoint.includes('/file?') ? ++latest : undefined
          if (selection) describe((prev) => ({ ...prev, recent: null }))
          const result = await request({ epoch, current }, name, endpoint, ...args)
          if (selection === latest)
            describe((prev) => ({ ...prev, recent: { path: result.path, binary: result.binary } }))
          if (endpoint.endsWith('/changes') || endpoint.includes('/tree?'))
            describe((prev) => ({ ...prev, branch: result.branch, truncated: result.truncated }))
          return result
        },
      },
      invokeWorker: async () => {
        throw Error('无执行权限')
      },
    },
    update(revision) {
      snapshot = {
        sessions: [{ workspace: current, id: current, runs: [{ finishedAt: revision }] }],
      }
      for (const cb of listeners) cb()
    },
    close() {
      for (const id of channels) streams.delete(id)
      channels.clear()
      listeners.clear()
    },
  }
}
class Boundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p role="alert">插件已停止，请关闭并重新打开。</p>
    ) : (
      this.props.children
    )
  }
}

// Each tab has a distinct SDK lifetime, including two instances of the same App.
export function AppTab({ tab, state, active, edit, dark, open }) {
  // The Files App reports its selected path in an effect keyed by this callback.
  // Keep it stable when other tabs render or the activity snapshot changes.
  const title = useCallback(
    (value) =>
      edit((list) => {
        if (!list.some((t) => t.id === tab.id && t.title !== value)) return list
        return list.map((t) => (t.id === tab.id ? { ...t, title: value } : t))
      }),
    [edit, tab.id],
  )
  const { name, path } = tab
  // Preferences apply to new tabs. Never restart an active PTY on a setting change.
  const [overrides] = useState(() => configuration(name, state.preferences))
  const [meta, describe] = useState()
  const [local] = useState(() => services(state, name, describe))
  const [component, set] = useState()
  const [failure, fail] = useState(false)
  const [retry, again] = useState(0)
  const target = useRef(path ? { path, key: tab.key } : undefined)
  useEffect(() => {
    const { manifest: m, load, accessory } = catalog.find((item) => item.name === name)
    const runtime = new AppRuntime()
    let closed = false
    const activate = async () => {
      const [app, companion] = await Promise.all([load(), accessory?.()])
      if (closed) return
      const config = Object.fromEntries(
        Object.entries(m.config ?? {}).map(([k, v]) => [k, v.default]),
      )
      Object.assign(config, overrides)
      const prepared = await runtime.prepare(
        { pluginId: m.id, generation: 1, version: m.version },
        app.default,
        local.value,
        m.panels.map(({ id }) => ({ kind: 'app.panel', id })),
        config,
        5000,
      )
      if (closed) {
        await prepared.scope.dispose()
        return
      }
      prepared.scope.add(local.close)
      runtime.publish(prepared)
      const Panel = prepared.panels.get(name)
      if (!Panel) throw Error()
      set({ Panel, Accessory: companion?.default })
    }
    activate().catch(() => {
      if (!closed) fail(true)
    })
    return () => {
      closed = true
      local.close()
      void runtime.unload(m.id)
    }
  }, [name, retry, local, overrides])
  useEffect(() => local.update(state.hint.revision), [local, state.hint.revision])
  const { Panel, Accessory } = component ?? {}
  if (failure)
    return (
      <p role="alert">
        插件未能加载。
        <button
          onClick={() => {
            fail(false)
            again(retry + 1)
          }}
        >
          重试
        </button>
      </p>
    )
  if (!Panel) return <p role="status">正在打开插件…</p>
  return (
    <Boundary>
      {meta && (name === 'changes' || meta.truncated) && (
        <div className="app-context">
          <span>{name === 'changes' ? '⑂ ' + (meta.branch || '分离 HEAD') : ''}</span>
          {meta.truncated && <b>列表不完整，已过滤或截断</b>}
        </div>
      )}
      {name === 'files' && meta?.recent && (
        <FileActions
          open={open}
          enabled={state.enabled}
          path={meta.recent.path}
          recent={meta.recent}
        />
      )}
      <Panel
        workspaceId={state.current}
        sessionId={state.current}
        panelId={name}
        theme={dark ? 'dark' : 'light'}
        visible={active && state.visible}
        fileTarget={target.current}
        alerts={name === 'alerts' ? state.alerts : undefined}
        onTitle={title}
      />
      {Accessory && <Accessory meta={meta} />}
    </Boundary>
  )
}
