import {
  Component,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { Puzzle, RefreshCw } from 'lucide-react'
import { Extensions, type Panel } from './extensions.ts'
import type { Host } from './host.ts'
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
  const [text, edit] = useState(''),
    [panel, show] = useState<Panel>(),
    [issue, warn] = useState('')
  useEffect(() => {
    void host.refresh()
    return () => host.close()
  }, [host])
  function clear() {
    host.clearSelection()
    edit('')
    show(undefined)
    warn('')
  }
  async function run(id: string, key: string, next: (v?: View) => void, selection?: string) {
    try {
      const result = await host.run(id, key, selection)
      clear()
      if (result) {
        show(result)
        next('panel')
      } else next()
    } catch (e) {
      warn(e instanceof Error ? e.message : '插件执行失败')
    }
  }
  const sharing = state.active.filter((a) => a.bundle.manifest.permissions[0] === 'selection.read')
  const writing = state.active.filter((a) => a.bundle.manifest.permissions[0] !== 'selection.read')
  function render(view: View, next: (v?: View) => void) {
    if (view === 'apps')
      return (
        <>
          <small>只启用已审核的同源代码。插件与页面拥有相同权限。授权范围为当前账号和项目。</small>
          <button disabled={state.loading} onClick={host.refresh}>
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
          {state.apps.map((b) => {
            const { manifest: m } = b
            const current = state.active.find((a) => a.bundle.manifest.id === m.id)
            const same = current && JSON.stringify(current.bundle) === JSON.stringify(b)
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
                <div className="actions">
                  {current?.bundle.manifest.permissions[0] === 'activity.read' && (
                    <button disabled={state.loading} onClick={() => next('activity')}>
                      打开提醒设置
                    </button>
                  )}
                  {current && (
                    <button
                      disabled={state.loading}
                      aria-label={'停用 ' + m.name}
                      onClick={() => void host.disable(m.id)}
                    >
                      停用
                    </button>
                  )}
                  {!same && (
                    <button
                      disabled={state.loading}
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
          <Content render={content} params={panel.params} />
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
        : writing
    return (
      <>
        {share && (
          <>
            <small>请移除敏感信息。只有选中的命令会通过插件接口收到以下内容。</small>
            <textarea
              rows={6}
              value={text}
              aria-label="确认分享内容"
              onChange={(e) => edit(e.target.value)}
            />
          </>
        )}
        {visible.map(({ bundle: { manifest: m }, registration }) => (
          <section className="app-info" key={m.id}>
            <strong>{m.name}</strong>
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
                disabled={share && !text.trim()}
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
    clear,
    edit,
    observe: host.observe,
    watching: state.watching,
    canShare: !!sharing.length,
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
