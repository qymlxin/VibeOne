import {
  Component,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react'
import { ChevronRight, Puzzle, RefreshCw, Search } from 'lucide-react'
import type { Member, Requirement } from '../../../packages/contracts/model.ts'
import type { AppPanelProps } from '../../../packages/plugin-sdk/src/app.ts'
import { useEndpoint, useApp, failure, request } from '../src/api.ts'
import { Waiting } from '../src/ui.tsx'
import { ProjectHost, type Bundle, type Entry, type Settings, type Change } from './plugin-host.ts'
import './extensions.css'

type Props = { project: string; member: Member; sessionRevision: string; item?: Requirement }
function useExtensions() {
  const { ws, notify } = useApp()
  const [host] = useState(() => new ProjectHost(ws.project.id, notify))
  const query = useEndpoint<Entry[]>('/plugins', 15000)
  useEffect(() => () => host.close(), [host])
  useEffect(() => {
    if (query.data && !query.error)
      void host.sync(query.data).catch(() => notify('插件未能同步，请刷新重试'))
  }, [host, query.data, query.error])
  return { host, query }
}
const Context = createContext<ReturnType<typeof useExtensions> | null>(null)
export function ExtensionHost({ children }: { children: ReactNode }) {
  return <Context.Provider value={useExtensions()}>{children}</Context.Provider>
}
class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    return this.state.error ? (
      <p role="alert">面板暂时不可用，请检查插件版本</p>
    ) : (
      this.props.children
    )
  }
}

export function Panels({ project, item }: Props) {
  const { host, query } = useContext(Context)!
  const apps = useSyncExternalStore(host.subscribe, host.snapshot)
  const [selected, set] = useState<Requirement>()
  const { notify } = useApp()
  useLayoutEffect(() => {
    host.select(item)
    set(item)
    return () => host.select()
  }, [host, item])
  if (selected !== item || !item || query.error) return null
  return apps.map(({ entry, registration }) => {
    const m = entry.installed!.manifest
    return (
      <section className="ext-panel" key={entry.id + '/' + entry.generation}>
        {m.panels.map((p) => {
          const Panel = registration.panels.get(p.id) as ComponentType<AppPanelProps>
          return (
            <Boundary key={p.id}>
              <h3>{p.title}</h3>
              <div>
                <Panel
                  workspaceId={project}
                  visible
                  panelId={p.id}
                  theme={document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}
                />
              </div>
            </Boundary>
          )
        })}
        {(m.commands ?? []).map((c) => (
          <button
            key={c.id}
            className="link"
            onClick={async () => {
              try {
                await registration.commands.get(c.id)!()
              } catch {
                notify('插件命令执行失败')
              }
            }}
          >
            {c.title}
            <ChevronRight size={13} />
          </button>
        ))}
      </section>
    )
  })
}

const labels = {
  install: '安装并启用',
  update: '确认更新',
  configure: '保存设置',
  enable: '启用',
  disable: '停用',
  uninstall: '确认卸载',
}
function settings(bundle: Bundle, entry: Entry) {
  const config: Settings = {}
  for (const [key, f] of Object.entries(bundle.manifest.config ?? {})) {
    const saved = entry.config[key]
    config[key] = saved !== undefined && typeof saved === f.type ? saved : f.default
  }
  return config
}
function Inspector({
  entry,
  discover,
  admin,
  done,
}: {
  entry: Entry
  discover: boolean
  admin: boolean
  done: (action: Change) => void
}) {
  const { host, query } = useContext(Context)!
  const { url, workspaceStale, notify } = useApp()
  const pkg = (discover ? entry.candidate : entry.installed)!
  const m = pkg.manifest
  const [config, edit] = useState(() => settings(pkg, entry))
  const [consent, agree] = useState(false)
  const [confirm, remove] = useState(false)
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const requestKey = useRef<{ payload: string; key: string }>(undefined)
  const locked = workspaceStale || busy
  async function apply(action: Change) {
    if (locked) return
    wait(true)
    report('')
    const replace = action === 'install' || action === 'update'
    const command = {
      id: entry.id,
      type: 'plugin.' + action,
      generation: entry.generation,
      ...(replace && { digest: pkg.digest, permissions: m.permissions }),
      ...((replace || action === 'configure') && { config }),
    }
    const payload = JSON.stringify(command)
    if (requestKey.current?.payload !== payload)
      requestKey.current = { payload, key: crypto.randomUUID() }
    const key = requestKey.current.key
    try {
      await host.change(entry, action, config, async () => {
        const receipt = await request<{ id: string; version: number }>(
          url + '/commands',
          command,
          'POST',
          key,
        )
        if (receipt.id !== entry.id || receipt.version !== entry.generation + 1)
          throw Error('插件回执不一致，请刷新')
      })
      notify(labels[action] + '成功')
      done(action)
      await query.refetch()
    } catch (e) {
      report(failure(e))
    } finally {
      wait(false)
    }
  }
  const update = entry.candidate && entry.candidate.digest !== entry.installed?.digest
  return (
    <section className="ext-inspector" aria-label="插件详情" aria-busy={busy}>
      <header>
        <div>
          <h2>{m.name}</h2>
          <small>
            v{m.version} · {m.author || '企业目录'} ·{' '}
            {discover
              ? entry.installed
                ? '有更新'
                : '未安装'
              : entry.enabled
                ? '已启用'
                : '已停用'}
          </small>
        </div>
        {admin && !discover && (
          <button
            className="outline"
            disabled={locked}
            onClick={() => apply(entry.enabled ? 'disable' : 'enable')}
          >
            {entry.enabled ? '停用' : '启用'}
          </button>
        )}
      </header>
      <p>{m.description}</p>
      <h3>扩展功能</h3>
      {m.panels.map((p) => (
        <div key={p.id}>需求面板 · {p.title}</div>
      ))}
      {m.commands?.map((c) => (
        <div key={c.id}>面板命令 · {c.title}</div>
      ))}
      <h3>项目权限</h3>
      <p>读取当前需求编号、阶段、任务依赖与验收计数</p>
      {m.permissions.includes('review.assist') && (
        <p>查看授权范围内的辅助评审，按需发起或取消只读评审。调用模型可能产生费用。</p>
      )}
      {admin && Object.keys(m.config ?? {}).length > 0 && (
        <fieldset disabled={locked}>
          <legend>项目设置</legend>
          {Object.entries(m.config!).map(([key, f]) =>
            f.type === 'boolean' ? (
              <label className="ext-consent" key={key}>
                <input
                  type="checkbox"
                  checked={!!config[key]}
                  onChange={(e) => edit({ ...config, [key]: e.target.checked })}
                />
                {f.title}
              </label>
            ) : (
              <label key={key}>
                {f.title}
                <input
                  type="text"
                  value={String(config[key])}
                  maxLength={240}
                  onChange={(e) => edit({ ...config, [key]: e.target.value })}
                />
              </label>
            ),
          )}
          {!discover && (
            <button className="outline" onClick={() => apply('configure')}>
              保存设置
            </button>
          )}
        </fieldset>
      )}
      <details>
        <summary>技术信息</summary>
        <code>{m.id}</code>
        <p>项目代次 {entry.generation}</p>
        <code>SHA-256 {pkg.digest}</code>
      </details>
      {discover && admin && update && (
        <>
          <p>此代码与工作台在同一网页中运行。请确认企业已审查该版本。</p>
          <label className="ext-consent">
            <input
              type="checkbox"
              checked={consent}
              disabled={locked}
              onChange={(e) => agree(e.target.checked)}
            />
            信任此版本并确认授权
          </label>
          <button
            className="primary"
            disabled={locked || !consent}
            onClick={() => apply(entry.installed ? 'update' : 'install')}
          >
            {entry.installed ? '确认更新' : '安装并启用'}
          </button>
        </>
      )}
      {admin &&
        !discover &&
        (confirm ? (
          <div>
            <p>卸载后本项目的插件设置会被清除。</p>
            <button className="outline" disabled={locked} onClick={() => remove(false)}>
              取消
            </button>{' '}
            <button className="outline" disabled={locked} onClick={() => apply('uninstall')}>
              确认卸载
            </button>
          </div>
        ) : (
          <button className="link ext-danger" disabled={locked} onClick={() => remove(true)}>
            卸载插件
          </button>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

export function Plugins({ member }: Props) {
  const { query } = useContext(Context)!
  const [discover, show] = useState(false)
  const [q, search] = useState('')
  const [selected, choose] = useState('')
  const admin = member.roles.includes('admin')
  const packages = (query.data ?? []).filter((row) =>
    discover ? row.candidate && row.candidate.digest !== row.installed?.digest : row.installed,
  )
  const rows = packages.filter((row) =>
    ((discover ? row.candidate : row.installed)!.manifest.name + ' ' + row.id)
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
  const entry = rows.find((row) => row.id === selected) ?? rows[0]
  function tab(next: boolean) {
    show(next)
    choose('')
    search('')
  }
  return (
    <div className="ext-center">
      <h1>插件中心</h1>
      <div className="ext-tabs">
        <button aria-pressed={!discover} onClick={() => tab(false)}>
          已安装
        </button>
        {admin && (
          <button aria-pressed={discover} onClick={() => tab(true)}>
            获取插件
          </button>
        )}
        <button
          className="ext-refresh"
          aria-label="刷新插件"
          disabled={query.isFetching}
          onClick={() => query.refetch()}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {!query.data || query.error ? (
        <Waiting error={query.error} retry={query.refetch} />
      ) : (
        <div className="ext-layout">
          <div>
            <label className="ext-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="搜索插件"
                placeholder="搜索插件"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {rows.map((row) => {
              const m = (discover ? row.candidate : row.installed)!.manifest
              return (
                <button
                  className="ext-row"
                  key={row.id}
                  aria-pressed={entry === row}
                  onClick={() => choose(row.id)}
                >
                  <Puzzle size={17} />
                  <span>
                    {m.name}
                    <small>
                      v{m.version} ·{' '}
                      {discover
                        ? row.installed
                          ? '有更新'
                          : '可安装'
                        : row.enabled
                          ? '已启用'
                          : '已停用'}
                    </small>
                  </span>
                </button>
              )
            })}
          </div>
          {entry ? (
            <Inspector
              key={[entry.id, entry.generation, discover, entry.candidate?.digest].join('/')}
              entry={entry}
              admin={admin}
              discover={discover}
              done={(action) => {
                if (action === 'install' || action === 'update') {
                  show(false)
                  search('')
                  choose(entry.id)
                }
              }}
            />
          ) : (
            <section className="ext-none">
              <Puzzle size={27} />
              <p>
                {q
                  ? '未找到匹配的插件'
                  : discover
                    ? '企业目录中没有可安装或更新的插件'
                    : '本项目尚未安装插件'}
              </p>
              {!q && !discover && admin && (
                <button className="outline" onClick={() => tab(true)}>
                  浏览企业目录
                </button>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
