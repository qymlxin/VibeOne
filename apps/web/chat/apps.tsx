import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { Puzzle, RefreshCw } from 'lucide-react'
import { PassageReview, confirmable } from './selection.tsx'
import { RetainedData } from './retained.tsx'
import { Extensions, type Panel } from './extensions.ts'
import type { Host } from './host.ts'
import type { Shortcut } from './shortcuts.ts'
import type { Drafts } from './composer.tsx'
import type { AppComponent } from '../../../packages/plugin-sdk/src/app.ts'
import type { Json } from '../../../packages/plugin-sdk/src/protocol.ts'

class Guard extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <span className="danger">插件面板不可用</span> : this.props.children
  }
}
function Content({ render, params }: { render: AppComponent; params?: Record<string, Json> }) {
  return <>{render({ visible: true, params }) as ReactNode}</>
}
type View = 'apps' | 'activity' | 'commands' | 'share' | 'panel'
export function useApps(
  project: string,
  user: string,
  drafts: Drafts,
  notify: (s: string) => void,
  client: Host,
) {
  const host = useMemo(
    () => new Extensions(project, user, drafts, notify, client),
    [project, user, drafts, notify, client],
  )
  const state = useSyncExternalStore(host.subscribe, host.snapshot)
  const epoch = useRef(0)
  const [shortcut, selectShortcut] = useState<Shortcut>()
  const [manage, review] = useState('')
  const [running, execute] = useState('')
  const [text, edit] = useState(''),
    [panel, show] = useState<Panel>(),
    [issue, warn] = useState('')
  useEffect(() => {
    void host.refresh()
    return () => {
      epoch.current++
      host.close()
    }
  }, [host])
  function clear() {
    epoch.current++
    review('')
    selectShortcut(undefined)
    execute('')
    host.clearSelection()
    edit('')
    show(undefined)
    warn('')
  }
  async function run(id: string, key: string, next: (v?: View) => void, selection?: string) {
    if (running) return
    const current = ++epoch.current
    execute(id)
    warn('')
    try {
      const result = await host.run(id, key, selection, shortcut)
      if (epoch.current !== current) return
      if (result) {
        edit('')
        show(result)
        next('panel')
      } else next()
    } catch (e) {
      if (epoch.current === current) warn(e instanceof Error ? e.message : '插件执行失败，请重试。')
    } finally {
      if (epoch.current === current) execute('')
    }
  }
  const sharing = state.active.filter((a) => a.bundle.manifest.permissions[0] === 'selection.read')
  const writing = state.active.filter((a) =>
    ['activity.read', 'composer.write'].includes(a.bundle.manifest.permissions[0]),
  )
  function render(view: View, next: (v?: View) => void) {
    if (view === 'apps')
      return (
        <>
          <small>只启用已审核的同源代码。插件与页面拥有相同权限。授权范围为当前账号和项目。</small>
          <button disabled={state.loading || !!running} onClick={host.refresh}>
            <RefreshCw />
            {state.loading ? '加载中…' : '刷新目录'}
          </button>
          {!state.loading && !state.apps.length && (
            <small>当前项目未部署插件。聊天和排队始终可用。</small>
          )}
          {state.error && (
            <div className="error" role="alert">
              {state.error}
            </div>
          )}
          {issue && (
            <div role="alert" className="error">
              {issue} 请重新点击命令。
            </div>
          )}
          {state.apps.map((b) => {
            const { manifest: m } = b
            const current = state.active.find((a) => a.bundle.manifest.id === m.id)
            const same = current && JSON.stringify(current.bundle) === JSON.stringify(b)
            const dataApp = m.permissions[0] === 'storage.local'
            const standalone =
              current &&
              ['storage.local', 'insights.read'].includes(current.bundle.manifest.permissions[0])
            if (dataApp && !current && manage === m.id)
              return (
                <RetainedData
                  key={m.id}
                  host={host}
                  id={m.id}
                  name={m.name}
                  reset={() => review('')}
                  busy={state.loading || !!running}
                />
              )
            return (
              <section className="app-info" key={m.id}>
                <strong>
                  {m.name} · {m.version}
                </strong>
                <p>{m.description}</p>
                <small>
                  {m.author} ·{' '}
                  {
                    {
                      'storage.local': '在本机读写本应用数据',
                      'insights.read': '手动读取匿名项目汇总',
                      'selection.read': '读取确认后的片段',
                      'composer.write': '插入草稿',
                      'activity.read': '读取会话标识和执行状态',
                    }[m.permissions[0]]
                  }{' '}
                  · {m.id}
                </small>
                <details>
                  <summary>SHA-256 · {b.digest.slice(0, 12)}</summary>
                  <code>{b.digest}</code>
                </details>
                {current && !same && (
                  <small>正在运行 {current.bundle.manifest.version}，更新需重新授权。</small>
                )}
                <div className="actions wrap">
                  {dataApp && !current && (
                    <button
                      aria-label={'管理本地数据 ' + m.name}
                      disabled={state.loading || !!running}
                      onClick={() => review(m.id)}
                    >
                      管理本地数据
                    </button>
                  )}
                  {current?.bundle.manifest.permissions[0] === 'activity.read' && (
                    <button disabled={state.loading || !!running} onClick={() => next('activity')}>
                      打开提醒设置
                    </button>
                  )}
                  {current && (
                    <button
                      disabled={state.loading || !!running}
                      aria-label={'停用 ' + m.name}
                      onClick={() => void host.disable(m.id)}
                    >
                      停用
                    </button>
                  )}
                  {standalone &&
                    current.bundle.manifest.commands.map((c) => (
                      <button
                        className="primary"
                        disabled={state.loading || !!running}
                        key={c.id}
                        onClick={() => void run(m.id, c.id, next)}
                      >
                        {running === m.id ? '正在打开…' : c.title}
                      </button>
                    ))}
                  {!same && (
                    <button
                      disabled={state.loading || !!running}
                      className="primary"
                      aria-label={(current ? '信任并更新 ' : '信任并启用 ') + m.name}
                      onClick={() => void host.enable(b)}
                    >
                      {current ? '信任并更新' : '信任并启用'}
                    </button>
                  )}
                </div>
              </section>
            )
          })}
        </>
      )
    if (view === 'panel' && panel) {
      const app = state.active.find((a) => a.bundle.manifest.id === panel.id)
      const content = app?.registration.panels.get(panel.key)
      return content ? (
        <Guard>
          <div className="app-pane">
            <Content render={content} params={panel.params} />
          </div>
          {app &&
            ['storage.local', 'insights.read'].includes(app.bundle.manifest.permissions[0]) && (
              <button onClick={() => next('apps')}>返回项目插件</button>
            )}
        </Guard>
      ) : (
        <p>插件已停用</p>
      )
    }
    const share = view === 'share'
    const visible = share
      ? sharing
      : view === 'activity'
        ? writing.filter((a) => a.bundle.manifest.permissions[0] === 'activity.read')
        : shortcut
          ? writing.filter((a) => a.bundle === shortcut.bundle)
          : writing
    return (
      <>
        {shortcut &&
          (!visible.length ? (
            <p role="alert">插件已变更，请关闭后重选。</p>
          ) : (
            <small>仅在确认插入后替换光标处的指令。关闭弹窗可保留原文。</small>
          ))}
        {share && (
          <PassageReview
            text={text}
            edit={(value) => {
              edit(value)
              warn('')
            }}
            busy={!!running}
          />
        )}
        {visible.map(({ bundle: { manifest: m }, registration }) => (
          <section className="app-info" key={m.id}>
            <strong>{m.name}</strong>
            {share && <small>{m.description}</small>}
            {!share &&
              m.panels.map((p) => (
                <Guard key={p.id}>
                  <Content render={registration.panels.get(p.id)!} />
                </Guard>
              ))}
            {m.commands.map((c) => (
              <button
                key={c.id}
                className="primary"
                disabled={!!running || (share && !confirmable(text))}
                onClick={() => void run(m.id, c.id, next, share ? text : undefined)}
              >
                {c.title}
              </button>
            ))}
          </section>
        ))}
        {issue && (
          <div className="error" role="alert">
            {issue}
          </div>
        )}
      </>
    )
  }
  return {
    render,
    title: panel
      ? state.active.find((a) => a.bundle.manifest.id === panel.id)?.bundle.manifest.name
      : undefined,
    clear,
    edit,
    observe: host.observe,
    watching: state.watching,
    canShare: !!sharing.length,
    packages: writing.map((a) => a.bundle),
    selectShortcut,
    canWrite: !!writing.length,
  }
}
export function AppButton({ open }: { open: () => void }) {
  return (
    <button className="icon" aria-label="插件命令" title="插件命令" onClick={open}>
      <Puzzle />
    </button>
  )
}
