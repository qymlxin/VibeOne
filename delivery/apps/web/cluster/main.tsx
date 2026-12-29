import { useState, useRef, useEffect, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  Layers,
  Inbox,
  CheckCircle2,
  Rocket,
  ScrollText,
  Puzzle,
  ChevronsUpDown,
  Moon,
  Sun,
  PanelLeft,
  LogOut,
  ChevronRight,
  type LucideIcon,
} from 'lucide-react'
import type { Session, Workspace } from '../../../packages/contracts/views.ts'
import type { Command, Applied } from '../../../packages/contracts/commands.ts'
import { AppContext, client, request, failure } from '../src/api.ts'
import { Brand } from '../src/brand.tsx'
import { route, permissionText, navLabels, type View, type Tab } from '../src/labels.ts'
import { Icon, Waiting, Modal, MenuButton, MemberName } from '../src/ui.tsx'
import { ExtensionHost, Plugins } from './extensions.tsx'
import { Board } from './queue.tsx'
import '../src/workspace.css'
import '../src/app.css'
import './theme.css'

const groups: [string, [View, LucideIcon][]][] = [
  [
    '工作空间',
    [
      ['work', Layers],
      ['inbox', Inbox],
      ['reviews', CheckCircle2],
    ],
  ],
  [
    '交付记录',
    [
      ['releases', Rocket],
      ['audit', ScrollText],
    ],
  ],
  ['扩展', [['integrations', Puzzle]]],
]
const labels = { ...navLabels, integrations: '插件中心' }
const isMobile = () => matchMedia('(max-width:760px)').matches
const appearance = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
function theme(value: string) {
  document.documentElement.dataset.theme = value
  try {
    localStorage.setItem('vibe-theme', value)
  } catch {
    /* An ephemeral theme still works. */
  }
}
try {
  theme(
    localStorage.getItem('vibe-theme') === 'dark'
      ? 'dark'
      : localStorage.getItem('vibe-theme') === 'light'
        ? 'light'
        : appearance,
  )
} catch {
  document.documentElement.dataset.theme = appearance
}

const channel =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('vibeone-cluster-session') : null
function reset() {
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
}
channel?.addEventListener('message', () => {
  reset()
  void client.invalidateQueries({ queryKey: ['session'] })
})

async function sessionChange(token?: string) {
  const state = await request<Session>(
    '/api/session',
    token === undefined ? undefined : { token },
    token === undefined ? 'DELETE' : 'POST',
  )
  await client.cancelQueries({ queryKey: ['session'] })
  reset()
  client.setQueryData(['session'], state)
  channel?.postMessage('refresh')
}

function Login() {
  const field = useRef<HTMLInputElement>(null)
  const [busy, update] = useState(false)
  const [error, report] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    update(true)
    report('')
    try {
      await sessionChange(field.current!.value.trim())
    } catch (e) {
      report(failure(e))
      field.current?.select()
    } finally {
      update(false)
    }
  }
  return (
    <main className="access">
      <form onSubmit={submit}>
        <div className="brand">
          <Brand />
        </div>
        <h1>登录工作台</h1>
        <p>使用企业分配的 VibeOne 个人访问密钥。</p>
        <label>
          访问密钥
          <input
            type="password"
            required
            autoComplete="current-password"
            ref={field}
            maxLength={4096}
            readOnly={busy}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? '正在登录…' : '登录'}
        </button>
      </form>
    </main>
  )
}

function Start() {
  const [current, set] = useState(route)
  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => request<Session>('/api/session'),
  })
  useEffect(() => {
    const change = () => set(route())
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    const revision = session.data?.sessionRevision
    client.removeQueries({
      predicate: (q) => q.queryKey[0] === 'data' && q.queryKey[2] !== revision,
    })
  }, [session.data?.sessionRevision])
  if (session.error || !session.data)
    return <Waiting error={session.error} retry={session.refetch} />
  const info = session.data
  if (!info.user || !info.sessionRevision || !info.projects.length) return <Login />
  const project = (info.projects.find((p) => p.id === current.project) ?? info.projects[0]!).id
  const valid =
    current.project === project &&
    groups.some(([, links]) => links.some(([view]) => current.view === view))
  return (
    <Project
      key={info.sessionRevision + '/' + project}
      project={project}
      session={info}
      current={valid ? current : { project, view: 'work', id: undefined, tab: 'overview' }}
    />
  )
}

function Project({
  session,
  project,
  current,
}: {
  session: Session
  project: string
  current: ReturnType<typeof route>
}) {
  const url = '/api/projects/' + encodeURIComponent(project)
  const {
    data: ws,
    error,
    refetch,
  } = useQuery({
    queryKey: ['data', url, session.sessionRevision, '/workspace'],
    queryFn: () => request<Workspace>(url + '/workspace'),
    refetchInterval: 30000,
  })
  const [menu, showMenu] = useState(false)
  const [dialog, open] = useState<'' | 'project' | 'identity'>('')
  const [fold, toggleFold] = useState(false)
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark')
  const [message, setMessage] = useState('')
  const [logoutError, report] = useState('')
  const [leaving, leave] = useState(false)
  const timer = useRef<number>(undefined)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!menu) return
    const focus = document.activeElement
    nav.current?.querySelector<HTMLButtonElement>('.brand button')?.focus()
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showMenu(false)
    }
    const media = matchMedia('(max-width:760px)')
    const resize = () => {
      if (!isMobile()) showMenu(false)
    }
    document.addEventListener('keydown', handle)
    media.addEventListener('change', resize)
    return () => {
      document.removeEventListener('keydown', handle)
      media.removeEventListener('change', resize)
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus()
    }
  }, [menu])
  function notify(value: string) {
    setMessage(value)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 3500)
  }
  function go(view: View, id?: string, tab?: Tab) {
    showMenu(false)
    location.hash = '/' + project + '/' + view + (id ? '/' + id + (tab ? '/' + tab : '') : '')
  }
  const refresh = () =>
    client.invalidateQueries({ queryKey: ['data', url, session.sessionRevision] })
  async function apply(command: Command, key: string = crypto.randomUUID()) {
    if (error) throw Error('请先重新加载项目权限')
    const result = await request<Applied>(url + '/commands', command, 'POST', key)
    await refresh()
    return result
  }
  async function logout() {
    if (leaving) return
    leave(true)
    try {
      await sessionChange()
    } catch (e) {
      report(failure(e))
      leave(false)
    }
  }
  if (!ws)
    return (
      <main className="access">
        <section>
          <Waiting error={error} retry={refetch} />
          {error && (
            <button className="outline" onClick={logout}>
              退出登录
            </button>
          )}
          {logoutError && <p role="alert">{logoutError}</p>}
        </section>
      </main>
    )
  const details = current.view === 'integrations' || !!current.id
  return (
    <AppContext.Provider
      value={{
        url,
        current,
        ws,
        workspaceStale: !!error,
        sessionRevision: session.sessionRevision,
        demo: false,
        connectionDrafts: new Map(),
        go,
        notify,
        apply,
        refresh,
        menu: () => showMenu(true),
      }}
    >
      <ExtensionHost>
        <div
          className={
            'cluster shell' +
            (menu ? ' menu' : '') +
            (details ? ' show-detail' : '') +
            (fold ? ' fold' : '')
          }
        >
          <nav ref={nav} aria-label="主导航">
            <div className="brand">
              <Brand />
              <Icon
                label={menu ? '关闭导航' : fold ? '展开侧栏' : '折叠侧栏'}
                icon={PanelLeft}
                onClick={() => (menu ? showMenu(false) : toggleFold(!fold))}
              />
            </div>
            <button
              className="project"
              aria-label={'切换项目 ' + ws.project.name}
              title={ws.project.name}
              onClick={() => {
                showMenu(false)
                open('project')
              }}
            >
              <span className="project-mark">
                <Layers size={16} />
              </span>
              <strong>{ws.project.name}</strong>
              <ChevronsUpDown size={14} />
            </button>
            {groups.map(([group, links]) => (
              <div className="nav-group" key={group}>
                <small>{group}</small>
                {links.map(([view, Symbol]) => {
                  const count =
                    view === 'reviews'
                      ? ws.counts.reviews
                      : view === 'inbox'
                        ? ws.counts.pending
                        : 0
                  const active = current.view === view
                  return (
                    <button
                      key={view}
                      aria-label={labels[view]}
                      aria-current={active ? 'page' : undefined}
                      className={active ? 'selected' : ''}
                      title={labels[view]}
                      onClick={() => go(view)}
                    >
                      <Symbol size={17} />
                      <span>{labels[view]}</span>
                      {count > 0 && <b>{count}</b>}
                    </button>
                  )
                })}
              </div>
            ))}
            <div className="grow" />
            <div className="identity">
              <button
                className="account"
                aria-label="个人与权限"
                title="个人与权限"
                onClick={() => {
                  showMenu(false)
                  open('identity')
                }}
              >
                <MemberName avatarOnly id={ws.member.id} />
                <span>
                  <strong>{ws.member.name}</strong>
                  <small>{permissionText[ws.member.roles[0]!]}</small>
                </span>
              </button>
              <Icon
                icon={dark ? Sun : Moon}
                label="切换主题"
                onClick={() => {
                  theme(dark ? 'light' : 'dark')
                  setDark(!dark)
                }}
              />
            </div>
          </nav>
          {menu && <div className="scrim" onClick={() => showMenu(false)} />}
          <div className="cluster-panes" inert={menu}>
            {error ? (
              <div className="grow">
                <Waiting error={error} retry={refetch} />
              </div>
            ) : current.view === 'integrations' ? (
              <main className="detail scroll">
                <div className="crumb">
                  <MenuButton />
                  {ws.project.name}
                  <ChevronRight size={14} />
                  插件中心
                </div>
                <div className="content">
                  <Plugins
                    project={project}
                    member={ws.member}
                    sessionRevision={session.sessionRevision!}
                  />
                </div>
              </main>
            ) : (
              <Board key={current.view} />
            )}
          </div>
          {dialog === 'project' && (
            <Modal title="切换项目" close={() => open('')}>
              {session.projects.map((p) => (
                <button
                  key={p.id}
                  className="wide-row"
                  aria-current={p.id === project ? 'true' : undefined}
                  onClick={() => {
                    open('')
                    location.hash = '/' + p.id + '/work'
                  }}
                >
                  <Layers size={16} />
                  <strong>{p.name}</strong>
                  <code>{p.id}</code>
                </button>
              ))}
            </Modal>
          )}
          {dialog === 'identity' && (
            <Modal title="个人与权限" close={() => open('')} busy={leaving}>
              <h3>{ws.member.name}</h3>
              <p>
                {ws.project.name} · {ws.member.roles.map((r) => permissionText[r]).join('、')}
              </p>
              {logoutError && (
                <p role="alert" className="error">
                  {logoutError}
                </p>
              )}
              <button className="outline logout" disabled={leaving} onClick={logout}>
                <LogOut size={15} />
                退出登录
              </button>
            </Modal>
          )}
          {message && (
            <div className="toast" role="status">
              {message}
            </div>
          )}
        </div>
      </ExtensionHost>
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <Start />
  </QueryClientProvider>,
)
