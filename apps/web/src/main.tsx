import type { Draft } from '../../../packages/contracts/connections.ts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  Inbox,
  Layers,
  CircleCheckBig,
  CalendarRange,
  Bell,
  Bot,
  Activity,
  ChevronsUpDown,
  PanelLeft,
  Box,
  Rocket,
  Sun,
  Moon,
  ScrollText,
  ArrowRight,
  Plug,
  UsersRound,
  LogOut,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react'
import type { Session, Workspace } from '../../../packages/contracts/views.ts'
import type { Applied, Command } from '../../../packages/contracts/commands.ts'
import { Brand } from './brand.tsx'
import { Redeem } from './members.tsx'
import { AppContext, client, request, failure } from './api.ts'
import { navLabels, permissionText, route, taskAnchor, type View, type Tab } from './labels.ts'
import { Icon, Modal, Waiting, MemberName, MenuButton } from './ui.tsx'
import type { ProjectTally } from '../../../packages/contracts/project-notices.ts'
import { ProjectSwitcher } from './project-switcher.tsx'
import { RouteState } from './route-state.tsx'
import './workspace.css'
import './app.css'

const groups: [string, [View, LucideIcon, (keyof Workspace['counts'])?][]][] = [
  [
    '工作空间',
    [
      ['work', Layers],
      ['notifications', Bell, 'notifications'],
      ['iterations', CalendarRange],
      ['inbox', Inbox, 'pending'],
      ['reviews', CircleCheckBig, 'reviews'],
      ['runs', Bot, 'runs'],
    ],
  ],
  [
    '发布与运维',
    [
      ['releases', Rocket],
      ['resources', Box],
      ['incidents', Activity, 'incidents'],
    ],
  ],
  [
    '项目管理',
    [
      ['members', UsersRound],
      ['integrations', Plug],
      ['audit', ScrollText],
    ],
  ],
]
function notifySessions() {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel('vibeone-session')
  channel.postMessage('refresh')
  channel.close()
}
function Login({ methods }: { methods: Session['login'] }) {
  const [key, chooseKey] = useState(!methods.enterprise)
  const [invite, redeem] = useState(false)
  const [error, setError] = useState(
      location.hash === '#auth-error' ? '企业登录未完成，请重试或联系管理员。' : '',
    ),
    [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  async function enter(token?: string) {
    const info = await request<Session>('/api/session', { token })
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
    client.setQueryData(['session'], info)
  }
  if (invite && methods.invitation)
    return (
      <main className="access">
        <Redeem
          claim={async (code) =>
            (await request<{ token: string }>('/api/invitations/redeem', { code })).token
          }
          enter={enter}
          back={() => redeem(false)}
        />
      </main>
    )
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!key) {
        const fragment = /^#\/[A-Za-z0-9_/-]{0,240}$/.test(location.hash) ? location.hash : ''
        const redirect = await request<{ url: string }>('/api/oidc/start', { fragment })
        location.assign(redirect.url)
        return
      }
      await enter(field.current?.value)
    } catch (err) {
      setError(failure(err))
      field.current?.select()
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="access">
      <form onSubmit={login}>
        <div className="brand">
          <Brand />
        </div>
        <h1>进入工作空间</h1>
        {key ? (
          <>
            <p>使用管理员分配的个人访问密钥登录。</p>
            <label>
              访问密钥
              <input
                ref={field}
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                maxLength={4096}
              />
            </label>
          </>
        ) : (
          <p>使用企业身份登录已分配的项目。</p>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? (
            <LoaderCircle size={16} className="spin" />
          ) : key ? (
            '登录'
          ) : (
            methods.enterprise + ' · 单点登录'
          )}{' '}
          <ArrowRight size={16} />
        </button>
        {methods.invitation && (
          <button
            type="button"
            disabled={busy}
            className="link"
            onClick={() => {
              setError('')
              redeem(true)
            }}
          >
            使用邀请码
          </button>
        )}
        {methods.enterprise && methods.key && (
          <button
            type="button"
            disabled={busy}
            className="link"
            onClick={() => {
              chooseKey(!key)
              setError('')
            }}
          >
            {key ? '返回企业登录' : '改用个人访问密钥'}
          </button>
        )}
      </form>
    </main>
  )
}
function visit(project: string, view: View = 'work', id?: string, tab?: Tab, task?: string) {
  const segments = id
    ? view === 'connections' || view === 'topology' || view === 'iterations'
      ? [id]
      : [id, tab ?? 'overview']
    : []
  const anchor = taskAnchor(view, id, tab, task)
  if (anchor) segments.push(anchor)
  location.hash = ['', project, view, ...segments].join('/')
}
async function readSwitchPage(ids: string[]) {
  const result = await request<ProjectTally[]>(
    '/api/session/project-notices?' + new URLSearchParams({ ids: ids.join(',') }),
  )
  if (
    !Array.isArray(result) ||
    result.length !== ids.length ||
    result.some(
      (row, i) =>
        row?.id !== ids[i] ||
        ![row.unread, row.reviews, row.incidents, row.deadlines].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        row.reviews + row.incidents + row.deadlines > row.unread,
    )
  )
    throw Error('未能核对项目通知')
  return result
}
function Shell({
  session,
  project,
  current,
}: {
  session: Session
  project: string
  current: ReturnType<typeof route>
}) {
  const url = '/api/projects/' + project
  const work = current.view === 'work'
  const section = work
    ? 'requirements'
    : current.view === 'iterations' || current.view === 'notifications'
      ? current.view
      : 'destinations'
  const screen = useQuery({
    queryKey: ['screen', section],
    staleTime: Infinity,
    queryFn: async () => {
      switch (section) {
        case 'requirements':
          return (await import('./requirements.tsx')).Requirements
        case 'iterations':
          return (await import('./iterations.tsx')).Iterations
        case 'notifications':
          return (await import('./notifications.tsx')).Notifications
        case 'destinations':
          return (await import('./destinations.tsx')).Destination
      }
    },
  })
  const Screen = screen.data
  const [dark, theme] = useState(document.documentElement.dataset.theme === 'dark')
  const [connectionDrafts] = useState(() => new Map<string, Draft[]>())
  const [fold, collapse] = useState(localStorage.getItem('vibe-fold') === 'yes')
  const [menu, toggle] = useState(false),
    [modal, open] = useState<'project' | 'identity'>(),
    [toast, notify] = useState('')
  const {
    data: ws,
    error,
    refetch,
  } = useQuery({
    queryKey: ['workspace', url, session.sessionRevision],
    queryFn: () => request<Workspace>(url + '/workspace'),
    refetchInterval: 6000,
  })
  const seq = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (ws && seq.current !== undefined && seq.current !== ws.latest)
      void client.invalidateQueries({ queryKey: ['data', url] })
    seq.current = ws?.latest
  }, [ws, url])
  useEffect(() => {
    if (toast) {
      const handle = setTimeout(() => notify(''), 3200)
      return () => clearTimeout(handle)
    }
  }, [toast])
  useEffect(() => {
    document.title =
      navLabels[current.view] + ' · ' + (ws?.project.name ?? 'VibeOne') + ' · VibeOne'
  }, [current.view, ws?.project.name])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  function go(view: View, id?: string, tab?: Tab, task?: string) {
    toggle(false)
    visit(project, view, id, tab, task)
  }
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['data', url] }),
      client.invalidateQueries({ queryKey: ['workspace', url] }),
    ])
  }
  async function apply(c: Command, key: string = crypto.randomUUID()) {
    const result = await request<Applied>(url + '/commands', c, 'POST', key)
    await refresh()
    return result
  }
  function appearance() {
    const value = dark ? 'light' : 'dark'
    localStorage.setItem('vibe-theme', value)
    document.documentElement.dataset.theme = value
    theme(!dark)
  }
  async function logout() {
    try {
      await request('/api/session', undefined, 'DELETE')
      notifySessions()
      location.hash = ''
      location.reload()
    } catch (err) {
      notify(failure(err))
    }
  }
  if (!ws) return <Waiting error={error} retry={refetch} />
  return (
    <AppContext.Provider
      value={{
        connectionDrafts,
        ws,
        workspaceStale: !!error,
        url,
        demo: session.demo,
        sessionRevision: session.sessionRevision,
        current,
        go,
        menu: () => toggle(!menu),
        notify,
        apply,
        refresh,
      }}
    >
      <div
        className={
          'shell' +
          (fold ? ' fold' : '') +
          (menu ? ' menu' : '') +
          (current.view === 'work' && current.id ? ' show-detail' : '')
        }
      >
        <nav aria-label="主导航">
          <div className="brand">
            <Brand />
            <Icon
              icon={PanelLeft}
              label={fold ? '展开侧栏' : '折叠侧栏'}
              onClick={() => {
                if (menu) toggle(false)
                else {
                  localStorage.setItem('vibe-fold', fold ? 'no' : 'yes')
                  collapse(!fold)
                }
              }}
            />
          </div>
          <button
            className="project"
            aria-label={'切换项目 ' + ws.project.name}
            title={ws.project.name}
            onClick={() => open('project')}
          >
            <span className="project-mark">
              <Layers size={17} />
            </span>
            <strong>{ws.project.name}</strong>
            <ChevronsUpDown size={15} />
          </button>
          {groups.map(([group, links]) => (
            <div key={group} className="nav-group">
              <small>{group}</small>
              {links.map(([name, I, field]) => {
                if (name === 'members' && !ws.member.roles.includes('admin')) return null
                const selected =
                  current.view === name ||
                  (name === 'runs' && ['usage', 'worker'].includes(current.view)) ||
                  (name === 'releases' && current.view === 'flow') ||
                  (name === 'resources' && current.view === 'topology') ||
                  (name === 'integrations' &&
                    ['connections', 'readiness', 'install'].includes(current.view))
                const count = field ? ws.counts[field] : 0
                return (
                  <button
                    aria-label={navLabels[name] + (count > 0 ? ' ' + count : '')}
                    title={navLabels[name]}
                    key={name}
                    aria-current={selected ? 'page' : undefined}
                    className={selected ? 'selected' : ''}
                    onClick={() => go(name)}
                  >
                    <I size={17} />
                    <span>{navLabels[name]}</span>
                    {count > 0 && <b>{count}</b>}
                  </button>
                )
              })}
            </div>
          ))}
          <div className="grow" />
          <div className="identity">
            <button className="account" title="个人与权限" onClick={() => open('identity')}>
              <span className="sr-only">个人与权限</span>
              <MemberName id={ws.member.id} avatarOnly decorative />
              <span>
                <strong>{ws.member.name}</strong>
                <small>{session.demo ? '演示项目' : permissionText[ws.member.roles[0]!]}</small>
              </span>
            </button>
            <Icon icon={dark ? Sun : Moon} label="切换主题" onClick={appearance} />
          </div>
        </nav>
        {menu && <button className="scrim" aria-label="关闭导航" onClick={() => toggle(false)} />}
        {Screen ? (
          <Screen key={work ? 'work' : current.view + (current.id ?? '')} />
        ) : (
          <main className="destination scroll" tabIndex={0}>
            <div className="crumb">
              <MenuButton />
              {navLabels[current.view]}
            </div>
            <RouteState failed={!!screen.error} reload={() => location.reload()} />
          </main>
        )}
        {modal === 'project' && (
          <Modal title="切换项目" close={() => open(undefined)}>
            <ProjectSwitcher
              selected={project}
              projects={session.projects}
              load={readSwitchPage}
              go={(id, view) => {
                open(undefined)
                toggle(false)
                visit(id, view)
              }}
            />
          </Modal>
        )}
        {modal === 'identity' && (
          <Modal title="个人与权限" close={() => open(undefined)}>
            <h3>{ws.project.name}</h3>
            <p>
              {session.demo
                ? '这是独立的本机演示环境。示例数据不会触发真实模型或外部发布。'
                : '可联系项目管理员更新成员权限。'}
            </p>
            {ws.members.map((m) => (
              <div key={m.id} className="wide-row">
                <MemberName id={m.id} />
                <span className="grow" />
                <small>{m.roles.map((r) => permissionText[r]).join(' / ')}</small>
              </div>
            ))}
            {!session.demo && (
              <button className="outline logout" onClick={logout}>
                <LogOut size={15} />
                退出登录
              </button>
            )}
          </Modal>
        )}
        {(toast || error) && (
          <div className="toast" role="status">
            {toast || '连接中断，正在重试'}
          </div>
        )}
      </div>
    </AppContext.Provider>
  )
}

function App() {
  const [current, select] = useState(route)
  useEffect(() => {
    const change = () => select(route())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const { data, error, refetch } = useQuery({
    queryKey: ['session'],
    refetchInterval: 60_000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const info = await request<Session>('/api/session')
      return info.demo && !info.user ? request<Session>('/api/session', {}) : info
    },
  })
  useEffect(() => {
    if (!data || data.demo) return
    const revision = data.sessionRevision
    client.removeQueries({
      predicate: (q) =>
        ['data', 'workspace'].includes(String(q.queryKey[0])) && q.queryKey[2] !== revision,
    })
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('vibeone-session')
    channel.onmessage = () => {
      void client.invalidateQueries({ queryKey: ['session'] })
    }
    channel.postMessage('refresh')
    return () => channel.close()
  }, [data?.sessionRevision, data?.demo])
  if (!data) return <Waiting error={error} retry={refetch} />
  if (!data.user) return <Login methods={data.login ?? { key: true }} />
  const project = data.projects.find((p) => p.id === current.project)?.id ?? data.projects[0]!.id
  return (
    <Shell
      key={project + '/' + data.user.id + '/' + data.sessionRevision}
      session={data}
      project={project}
      current={current}
    />
  )
}

document.documentElement.dataset.theme =
  localStorage.getItem('vibe-theme') ??
  (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
)
