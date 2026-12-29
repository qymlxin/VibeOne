import { lazy, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  ListOrdered,
  Check,
  ChevronDown,
  CircleX,
  CornerUpLeft,
  Columns2,
  Ellipsis,
  PanelsTopLeft,
  Menu,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Pause,
  Pencil,
  Pin,
  Play,
  RotateCcw,
  Search,
  Users,
  Trash2,
  UsersRound,
} from 'lucide-react'
import {
  engineName,
  bytes,
  HostError,
  match,
  type Agent,
  type Host,
  type Profile,
  type Session,
  type Space,
} from './host.ts'
import { useTrajectoryDisplayMode, PRESET_ACCENTS } from './appearance.ts'
import { Avatar, AvatarProject, AppearanceEditor } from './avatar.tsx'
import { AgentForm, Rename, Roster, Start } from './forms.tsx'
import { DecisionPanel, useInbox } from './decisions.tsx'
import { Organize, useOrganization } from './organize.tsx'
import { useWorkspaceResize } from './resize.tsx'
import { ProjectRows, useProjectOrder } from './switcher.tsx'
import { PersonalProjects } from './projects.tsx'
import { NodeOptions } from './node-options.tsx'
import { DevicePanel } from './devices.tsx'
import { Lookup } from './lookup.tsx'
import { useReading, WindowBar } from './locate.tsx'
import { Feature } from './feature.tsx'
import { Kickoff, introIssue } from './starter.tsx'
import { Home } from './home.tsx'
import { useApps, AppButton } from './apps.tsx'
import { Composer, Drafts } from './composer.tsx'
import { Transcript, goTo, useHistory } from './transcript.tsx'
import { Retention } from './retention.tsx'
import { ChatTabs } from './tabs.tsx'
import { excerpt, Excerpts, type Excerpt } from './excerpts.tsx'
import { Navigation, ToolRail } from './navigation.tsx'
import { Sheet, useNarrow, usePref, type Apply } from './ui.tsx'

import { personalApp } from './personal.ts'

const QueuePanel = lazy(() => import('./queue.tsx').then((m) => ({ default: m.QueuePanel })))
const Library = lazy(() => import('./library.tsx').then((m) => ({ default: m.Library })))
const Reference = lazy(() => import('./reference.tsx').then((m) => ({ default: m.Reference })))
const NodeSetup = lazy(() => import('./node-setup.tsx'))
const Teams = lazy(() => import('./teams.tsx'))
const Requirements = lazy(() => import('./requirements/index.tsx'))
const titles = {
  requirements: '需求空间',
  compare: '选择对照对话',
  team: '团队预设',
  start: '新建对话',
  firstMember: '新建对话',
  fork: '从引用新建对话',
  library: '个人资料库',
  queue: '执行队列',
  inbox: '我的待办',
  agent: '创建成员',
  edit: '编辑成员',
  clone: '另建独立成员',
  rename: '重命名对话',
  members: '调整会话成员',
  clear: '取消全部排队消息？',
  reset: '重置上下文',
  projects: '切换项目',
  archive: '已归档对话',
  retention: '彻底删除对话',
  search: '搜索',
  settings: '设置',
  nodeSetup: '接入执行节点',
  drawer: '项目空间',
  details: '对话详情',
  more: '管理对话',
  organizeChat: '整理对话',
  organizeAgent: '整理成员',
  apps: '项目插件',
  commands: '插件命令',
  activity: '执行提醒设置',
  share: '处理选段',
  panel: '插件结果',
}
type Modal = keyof typeof titles
declare global {
  interface Window {
    vibeonePanel?: {
      context(hint: {
        user: string
        project: string
        session: string
        revision: number
        dark: boolean
        running?: boolean
        waiting?: boolean
      }): void
      clear(): void
      toggle(): void
    }
  }
}

type Props = {
  host: Host
  profile: Profile
  disconnect: () => void
  theme: string
  changeTheme: (s: string) => void
  accent: string
  changeAccent: (s: string) => void
}
export function Workspace({
  host,
  profile: initialProfile,
  disconnect,
  theme,
  changeTheme,
  accent,
  changeAccent,
}: Props) {
  const cache = useQueryClient()
  const [profile, replaceProfile] = useState(initialProfile)
  const [pid, chooseProject] = useState(profile.projects[0]!.id)
  const project = profile.projects.find((p) => p.id === pid)!
  const order = useProjectOrder(profile, pid)
  const organization = useOrganization(profile, pid)
  const arrangedRow = useRef<string | undefined>(undefined)
  const writable = project.role !== 'viewer',
    admin = project.role === 'admin'
  const [team, setTeam] = useState('chats')
  const [id, chooseSession] = useState(''),
    [home, setHome] = useState(false)
  const [requirements, showRequirements] = usePref('requirements', 'shown')
  const [seed, setSeed] = useState('')
  const [planDraft, setPlanDraft] = useState('')
  const closeRequirements = useRef<(() => boolean) | null>(null)
  const [quotation, quote] = useState('')
  const [source, setSource] = useState<Excerpt>()
  const quotationField = useRef<HTMLTextAreaElement>(null)
  const personal = admin && profile.host === 'local'
  const [modal, setModal] = useState<Modal>(),
    [query, filter] = useState(''),
    [subject, select] = useState<Agent>(),
    [snapshot, manage] = useState<Session>()
  const [error, warn] = useState(''),
    [notice, notify] = useState(''),
    [busy, wait] = useState(false)
  const [rail, toggle] = usePref('rail', 'open'),
    [details, show] = usePref('details', 'closed')
  const [trajectory, changeTrajectory] = useTrajectoryDisplayMode()
  const mobile = useNarrow(759),
    narrow = useNarrow(999)
  const overlay = useNarrow(1179)
  const [comparison, compare] = useState<{ project: string; main: string; other: string }>()
  const follow = useRef(true)
  const lock = useRef(false)
  const [byProject] = useState(() => new Map(profile.projects.map((p) => [p.id, new Drafts()])))
  const drafts = byProject.get(pid)!
  const apps = useApps(pid, profile.user.id, drafts, notify, host)
  const space = useQuery({
    queryKey: ['space', pid],
    refetchIntervalInBackground: apps.watching,
    queryFn: ({ signal }) => host.space(pid, signal),
    refetchInterval: (q) =>
      q.state.data?.sessions.some((s) => s.active || s.queued) ? 2200 : 5500,
  })
  useEffect(() => {
    if (!personalApp) return
    const refresh = () => void cache.invalidateQueries({ queryKey: ['space', pid] })
    window.addEventListener('vo:personal:refresh', refresh)
    return () => window.removeEventListener('vo:personal:refresh', refresh)
  }, [cache, pid])
  const agents = space.data?.agents ?? [],
    sessions = space.data?.sessions ?? []
  useEffect(() => apps.observe(space.data?.sessions), [apps.observe, space.data?.sessions])
  const engines = space.isError ? [] : (space.data?.engines ?? [])
  const claudeOnly = !!personalApp && engines.length === 1 && engines[0] === 'claude'
  const preferred = claudeOnly ? agents.find((a) => a.engine === 'claude') : undefined
  const active = sessions.filter((s) => !s.archived)
  const latest =
    snapshot && (modal === 'more' || modal === 'members' || modal === 'clear' || modal === 'queue')
      ? sessions.find((s) => s.id === snapshot.id)
      : undefined
  // Opening an action freezes exactly what the user reviewed. Polling may
  // reveal a conflict, but must not silently advance the mutation's guard.
  const target = modal === 'more' ? latest : snapshot
  // A background refresh must not cover a draft with another device's new session.
  const session = home
    ? undefined
    : (sessions.find((s) => s.id === id) ?? (drafts.intro.trim() ? undefined : active[0]))
  const intro = planDraft || (!home && !session && drafts.intro.trim() ? drafts.intro : '')
  const invalidIntro = introIssue(intro)
  const sid = session?.id
  const origin = sid && !session?.archived ? drafts.sources.get(sid) : undefined
  const original = origin && active.find((s) => s.id === origin.id)
  const reference =
    comparison && comparison.project === pid && comparison.main === sid && !session?.archived
      ? active.find((s) => s.id === comparison.other && s.id !== sid)
      : undefined
  useEffect(() => {
    if (comparison && !reference) compare(undefined)
  }, [comparison, reference])
  function closeReference() {
    compare(undefined)
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(
          mobile
            ? 'header [aria-label="管理对话"]'
            : '.workspace-utilities [aria-label="对照阅读"]',
        )
        ?.focus(),
    )
  }
  const live = useHistory(host, pid, session)
  const reading = useReading(host, pid, session, live, follow)
  const { history } = reading
  const inbox = useInbox(
    host,
    pid,
    profile.user.id,
    writable &&
      active.some(
        (s) =>
          s.active &&
          s.agentIds.some((id) => agents.some((a) => a.id === id && a.engine === 'claude')),
      ),
    writable && modal === 'inbox',
  )
  const pending = !inbox.isError ? inbox.data?.items[0] : undefined
  const desktop = window.vibeonePanel
  const revision = session && !session.active ? session.updatedAt : 0
  // The local alert App observes transitions. An unavailable read is not a completion.
  const running =
    space.isSuccess && !space.isPaused && session && !session.archived ? session.active : undefined
  const waiting =
    !writable || running === undefined
      ? undefined
      : !running
        ? false
        : inbox.isSuccess && !inbox.isPaused
          ? inbox.data.items.some(
              (item) => item.sessionId === sid && item.expiresAt > inbox.data.now,
            )
          : undefined
  useEffect(() => {
    if (!desktop) return
    const send = () =>
      desktop.context({
        user: profile.user.id,
        project: pid,
        session: sid ?? '@home',
        revision,
        ...(running === undefined ? {} : { running }),
        ...(waiting === undefined ? {} : { waiting }),
        dark: document.documentElement.classList.contains('dark'),
      })
    const observer = new MutationObserver(send)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    send()
    return () => observer.disconnect()
  }, [desktop, profile.user.id, pid, sid, revision, running, waiting])
  useEffect(() => () => desktop?.clear(), [desktop])
  const members =
    session?.agentIds.map((i) => agents.find((a) => a.id === i)).filter((a): a is Agent => !!a) ??
    []
  useEffect(() => {
    if (!home && sid && sid !== id) chooseSession(sid)
  }, [home, sid, id])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 2800)
    return () => clearTimeout(timer)
  }, [notice])
  function returnToRow(drawer?: HTMLElement) {
    const key = arrangedRow.current
    if (!key) return false
    arrangedRow.current = undefined
    // A keyboard user may already have moved to the new group heading.
    if (!drawer && document.activeElement && document.activeElement !== document.body) return true
    const scope = drawer ?? document
    const row = Array.from(scope.querySelectorAll<HTMLButtonElement>('[data-arrange]')).find(
      (button) => button.dataset.arrange === key,
    )
    const fallback = key.startsWith('a:') ? '成员目录' : '对话列表'
    const target = row ?? scope.querySelector<HTMLButtonElement>('[aria-label="' + fallback + '"]')
    target?.focus()
    return !!target
  }
  function dialog(next?: Modal, focusKey?: string) {
    if (lock.current) return
    arrangedRow.current = focusKey
    if (!next || next === 'apps') apps.clear()
    if (next !== 'requirements') setSeed('')
    if (next !== 'start' && next !== 'team' && next !== 'firstMember') setPlanDraft('')
    if (next !== 'fork') quote('')
    if (next !== 'fork') setSource(undefined)
    setModal(next)
    filter('')
    warn('')
  }
  function setupAgents() {
    if (personalApp) personalApp.open(pid)
    else dialog('nodeSetup')
  }
  const agentAction = admin && (
    <button onClick={setupAgents}>{personalApp ? '本机智能体' : '接入执行节点'}</button>
  )
  function open(s: string, p = pid) {
    if (lock.current) return
    reading.exit()
    setTeam('chats')
    chooseProject(p)
    chooseSession(s)
    setHome(false)
    dialog()
  }
  function openCreated(newId: string) {
    // Called only after a session or team receipt. The draft stays off the wire.
    if (intro) {
      drafts.data.set(newId, { text: intro })
      if (!planDraft && drafts.intro === intro) drafts.intro = ''
    }
    open(newId)
  }
  function projectsChanged(next: Profile, select?: string) {
    if (
      !profile.personalProjects ||
      !next.personalProjects ||
      next.host !== 'local' ||
      next.user.id !== profile.user.id ||
      !next.projects.some((p) => p.id === (select ?? pid))
    )
      throw Error('项目列表无法同步，请重新连接。')
    // A new identifier gets a new draft collection. Archiving keeps unsent
    // work private in memory until the same owner restores it or signs out.
    for (const p of next.projects) if (!byProject.has(p.id)) byProject.set(p.id, new Drafts())
    for (const p of profile.projects)
      if (!next.projects.some((q) => q.id === p.id)) {
        cache.removeQueries({ predicate: (q) => q.queryKey[1] === p.id })
      }
    cache.removeQueries({ queryKey: ['overview'] })
    replaceProfile(next)
    if (select) open('', select)
  }
  function fork(text: string, seq?: number, answer = false) {
    if (lock.current) return
    setSource(sid && seq ? excerpt(sid, seq, answer, history.turns) : undefined)
    quote(text)
    dialog('fork')
  }
  const canQuote =
    !source?.selected.length &&
    !!quotation.trim() &&
    !quotation.includes('\0') &&
    bytes(quotation) <= 32000
  function start(a?: Agent) {
    const choice = a ?? preferred
    select(choice)
    dialog(!choice && admin && claudeOnly ? 'firstMember' : 'start')
  }
  function edit(a?: Agent) {
    select(a)
    dialog(a ? 'edit' : 'agent')
  }
  function more(
    s: Session,
    next: 'more' | 'members' | 'clear' | 'queue' | 'rename' | 'reset' = 'more',
  ) {
    manage(s)
    dialog(next)
  }
  function locate(sessionId: string, seq: number) {
    if (lock.current) return
    const target = active.find((s) => s.id === sessionId)
    if (!target) {
      void space.refetch()
      warn('会话已变化，请刷新并重新检索。')
      return
    }
    open(sessionId)
    reading.seek(sessionId, seq)
  }
  function navigate(seq: number) {
    dialog()
    requestAnimationFrame(() => goTo(seq))
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        modal ||
        document.querySelector('[role=dialog]')
      )
        return
      if (e.key.toLowerCase() === 'n' && writable) {
        e.preventDefault()
        start()
      }
      if (['k', 'f'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        dialog('search')
      }
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (mobile) dialog('drawer')
        else toggle(rail === 'open' ? 'closed' : 'open')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const apply: Apply = async (command, after) => {
    if (lock.current) return
    lock.current = true
    wait(true)
    warn('')
    try {
      const result = await host.command(pid, command)
      if (command.type === 'session.delete') {
        await cache.cancelQueries({ queryKey: ['space', pid] })
        cache.setQueryData<Space>(
          ['space', pid],
          (space) =>
            space && {
              ...space,
              sessions: space.sessions.filter((s) => s.id !== command.id),
            },
        )
        drafts.forget(command.id)
        for (const key of ['history', 'window', 'queue', 'reference'])
          cache.removeQueries({ queryKey: [key, pid, command.id] })
        cache.removeQueries({ queryKey: ['inbox', pid] })
      }
      if (command.type === 'turn.respond')
        await cache.invalidateQueries({ queryKey: ['inbox', pid] })
      await cache.invalidateQueries({ queryKey: ['space', pid] })
      if (sid && command.type.startsWith('turn.'))
        void cache.invalidateQueries({ queryKey: ['history', pid, sid] })
      if (command.type === 'session.clear')
        void cache.invalidateQueries({ queryKey: ['history', pid, command.id] })
      if (command.type === 'agent.create') setTeam('people')
      lock.current = false
      dialog()
      after?.(result)
    } catch (e) {
      if (personalApp && e instanceof HostError && e.status === 412) {
        void space.refetch()
        warn('智能体连接已变化，未发送。请检查本机智能体后重试。')
      } else if (
        command.type === 'session.delete' &&
        e instanceof HostError &&
        (e.status === 409 || e.status === 404)
      ) {
        void space.refetch()
        warn(
          e.status === 409
            ? '会话已变化、仍有任务或属于受保护的旧版导入记录。请返回重新核对。'
            : '找不到会话。请返回归档列表重新核对。',
        )
      } else if (command.type === 'team.create' && e instanceof HostError && e.status === 409) {
        void space.refetch()
        warn('创建未完成。请确认项目中没有重名的成员。')
      } else if (command.type === 'turn.respond') {
        void cache.invalidateQueries({ queryKey: ['inbox', pid] })
        warn(
          e instanceof HostError && e.status === 409
            ? '请求已变化或过期，未提交。请核对最新状态。'
            : e instanceof Error
              ? e.message
              : '未收到回执，请核对处理记录。',
        )
      } else if (
        e instanceof HostError &&
        e.status === 409 &&
        (command.type === 'turn.revise' || command.type === 'session.order')
      ) {
        void cache.invalidateQueries({ queryKey: ['queue', pid] })
        warn('未保存。请核对最新的等待消息或队列顺序。')
      } else if (
        e instanceof HostError &&
        e.status === 409 &&
        (command.type === 'session.members' || command.type === 'session.clear')
      ) {
        void cache.invalidateQueries({ queryKey: ['space', pid] })
        warn(
          command.type === 'session.members'
            ? '调整未生效。请保留有历史记录的成员，并核对当前成员和执行状态。'
            : '队列已变化，未取消任何消息。请返回重新核对。',
        )
      } else warn(e instanceof Error ? e.message : '操作失败，请重试。')
    } finally {
      lock.current = false
      wait(false)
    }
  }
  function pause(s: Session) {
    return (
      <button
        disabled={busy}
        onClick={() => void apply({ type: 'session.pause', id: s.id, value: !s.paused })}
      >
        {s.paused ? <Play /> : <Pause />}
        {s.paused ? '继续队列' : '暂停队列'}
      </button>
    )
  }
  function restore(s: Session) {
    return (
      <button
        disabled={busy}
        onClick={() =>
          void apply({ type: 'session.archive', id: s.id, value: false }, () => open(s.id))
        }
      >
        <ArchiveRestore />
        恢复对话
      </button>
    )
  }
  const resize = useWorkspaceResize({
    user: profile.user.id,
    project: pid,
    session: sid,
    reference: reference?.id,
    mobile,
    narrow,
    overlay,
    expanded: rail === 'open',
    details: details === 'open',
    setExpanded: (open) => toggle(open ? 'open' : 'closed'),
    setDetails: (open) => show(open ? 'open' : 'closed'),
  })
  const { expanded, peek } = resize
  const utility = { writable, personal, pending: !!pending, dialog }
  const sidebar = (
    <Navigation
      key={pid}
      requirements={requirements === 'shown'}
      {...utility}
      {...{
        admin,
        home,
        project,
        active,
        agents,
        sid,
        mobile,
        expanded,
        start,
        edit,
        open,
        more,
        team,
        setTeam,
      }}
      organization={organization}
      arrange={(a) => {
        select(a)
        dialog('organizeAgent')
      }}
      user={profile.user.name}
      notice={notify}
      online={!!space.data?.engines.length && !space.isError}
      expand={(value) => toggle(value ? 'open' : 'closed')}
      homepage={() => {
        if (!busy) {
          dialog()
          reading.exit()
          setHome(true)
          setTeam('chats')
        }
      }}
    />
  )
  const inspector = session && (
    <div className="inspect">
      <h4>会话成员 · {members.length}</h4>
      {members.map((a) => (
        <div className="row item" title={a.role} key={a.id}>
          <Avatar agent={a} />
          <span className="grow cut">{a.name}</span>
          <small>{engineName[a.engine]}</small>
        </div>
      ))}
      <h4>执行队列 · {session.queued}</h4>
      <small>
        {session.active
          ? '正在执行'
          : session.paused
            ? '暂停中'
            : session.queued
              ? '等待执行节点'
              : '暂无待执行消息'}
      </small>
      {!!session.queued && (
        <button onClick={() => more(session, 'queue')}>
          <ListOrdered />
          查看队列
        </button>
      )}
      {writable && !session.archived && pause(session)}
      <details className="conversation-id">
        <summary>会话标识</summary>
        <code tabIndex={0}>{session.id}</code>
        <small>
          {personalApp ? '已使用的对话会沿用首次绑定的工作目录。' : '供节点管理员绑定执行目录'}
        </small>
      </details>
      <h4>消息导航 · {session.turnCount}</h4>
      {history.turns.map((t) => (
        <button key={t.id} title={t.text.slice(0, 140)} onClick={() => navigate(t.seq)}>
          <small>{t.seq}</small>
          <span className="cut">{t.text}</span>
        </button>
      ))}
    </div>
  )
  const search = (
    <input
      type="search"
      autoFocus={modal === 'search'}
      value={query}
      aria-label="搜索内容"
      placeholder={
        modal === 'search'
          ? '搜索对话和历史消息'
          : modal === 'projects'
            ? '搜索项目名称或 ID'
            : '按名称搜索'
      }
      onChange={(e) => filter(e.target.value)}
    />
  )
  const rows = sessions.filter((s) => s.archived === (modal === 'archive') && match(s.title, query))
  const hits = query.trim()
    ? history.turns.filter((t) => match(t.text + ' ' + t.answer, query))
    : []
  const canSend = writable && !!session && !session.archived && !!members.length
  return (
    <AvatarProject userId={profile.user.id} projectId={pid}>
      <div className="shell" ref={resize.root}>
        {!mobile && (
          <aside
            id="vo-navigation"
            className={'workspace-navigation' + (expanded ? '' : ' compact')}
          >
            {sidebar}
          </aside>
        )}
        {resize.left}
        <main className="work">
          <header className="vo-conversation-header">
            <div className="row">
              {(mobile || !expanded) && (
                <button
                  className="icon"
                  title="打开导航"
                  aria-label="打开导航"
                  onClick={() => (mobile ? dialog('drawer') : toggle('open'))}
                >
                  {mobile ? <Menu /> : <PanelLeft />}
                </button>
              )}
              {session &&
                !mobile &&
                (members.length === 1 && members[0] ? (
                  <Avatar agent={members[0]} />
                ) : (
                  <span className="group-badge">
                    <Users />
                  </span>
                ))}
              <div className="vo-header-info">
                <span className="caption cut">
                  {home ? '首页' : (session?.title ?? '项目空间')}
                </span>
                <button
                  className="project"
                  aria-label={'切换项目，当前 ' + project.name}
                  onClick={() => dialog('projects')}
                >
                  <span className="cut">
                    {project.name}
                    {session
                      ? ' · ' +
                        (members.length === 1 && members[0]
                          ? engineName[members[0].engine]
                          : members.length + ' 位成员')
                      : ''}
                  </span>
                  <ChevronDown size={13} />
                </button>
              </div>
            </div>
            <div className="row">
              {mobile && desktop && (
                <button
                  className="icon"
                  aria-label="本机工具"
                  title="本机工具 · ⌘/Ctrl J"
                  onClick={() => desktop.toggle()}
                >
                  <PanelsTopLeft />
                </button>
              )}
              <button
                className="icon"
                aria-label="在项目中搜索"
                title="搜索 · ⌘/Ctrl K"
                onClick={() => dialog('search')}
              >
                <Search />
              </button>
              {session && (
                <>
                  {mobile && (
                    <button
                      className="icon"
                      aria-label="对话详情"
                      onClick={() => dialog('details')}
                    >
                      <PanelRight />
                    </button>
                  )}
                  <button
                    className="icon"
                    aria-label="管理对话"
                    title="管理对话"
                    onClick={() => more(session)}
                  >
                    <Ellipsis />
                  </button>
                </>
              )}
            </div>
          </header>
          <ChatTabs
            project={pid}
            sessions={space.data?.sessions}
            selected={sid}
            {...{ open, busy }}
          />
          {(space.isError || space.isPaused) && (
            <div className="error" role="alert">
              {space.data ? '项目未同步，显示上次结果。' : '暂时无法加载项目。'}
              <button onClick={() => void space.refetch()}>重试</button>
            </div>
          )}
          {!modal && error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {home ? (
            <Home
              profile={profile}
              host={host}
              start={writable ? () => start() : undefined}
              open={(p, s) => open(s, p)}
            />
          ) : !space.data ? (
            space.isPending &&
            !space.isPaused && (
              <p role="status" className="center">
                正在加载项目…
              </p>
            )
          ) : !session ? (
            writable ? (
              <Kickoff
                key={pid}
                project={project.name}
                drafts={drafts}
                start={() => start()}
                busy={busy}
                offline={space.isError || space.isPaused}
                agentAction={
                  personalApp || !engines.length ? (
                    agentAction
                  ) : (
                    <small>{engines.map((engine) => engineName[engine]).join(' · ')}</small>
                  )
                }
                tools={desktop ? () => desktop.toggle() : undefined}
              />
            ) : (
              <div className="welcome">
                <h1>在 {project.name} 开始对话</h1>
                <p>暂无可查看的对话。</p>
              </div>
            )
          ) : (
            <>
              {history.error && (
                <div className="error">
                  历史未同步 <button onClick={() => void history.refresh()}>重试</button>
                </div>
              )}
              {pending && pending.sessionId === sid && (
                <div className="banner" role="status">
                  Claude Code 正在等待你确认
                  <button onClick={() => dialog('inbox')}>查看待办</button>
                </div>
              )}
              {session.paused && !session.archived && (
                <div className="banner">队列已暂停。{writable && pause(session)}</div>
              )}
              {origin && original && !reading.point && (
                <div className="excerpt-origin">
                  <button
                    disabled={busy}
                    title={original.title + ' · 第 ' + origin.seq + ' 轮'}
                    aria-label="回到引用原文"
                    onClick={() => locate(original.id, origin.seq)}
                  >
                    <CornerUpLeft />
                    <span className="cut">{original.title}</span>
                    <span>第 {origin.seq} 轮</span>
                  </button>
                  <button
                    className="icon"
                    disabled={busy}
                    aria-label="关闭来源提示"
                    onClick={() => {
                      drafts.sources.delete(session.id)
                      notify('已关闭来源提示')
                      drafts.focus?.()
                    }}
                  >
                    <CircleX />
                  </button>
                </div>
              )}
              <WindowBar reading={reading} />
              <div
                id="chat-panel"
                role="region"
                aria-label={session.title}
                className={'conversation' + (!session.turnCount ? ' empty' : '')}
              >
                {history.pending ? (
                  <p className="center">正在读取对话…</p>
                ) : !session.turnCount && !reading.point ? (
                  canSend ? null : (
                    <div className="greeting">
                      {members.map((a) => (
                        <Avatar key={a.id} agent={a} animated />
                      ))}
                      <h1>{session.title}</h1>
                      <p>
                        {members.length > 1
                          ? '用 @ 指定接收消息的成员，各自保留独立上下文。'
                          : members[0]?.role}
                      </p>
                    </div>
                  )
                ) : (
                  <Transcript
                    key={pid + ':' + session.id + (reading.point ? ':history' : '')}
                    {...{ host, pid, history, agents: members, busy, drafts, notify, follow }}
                    share={
                      apps.canShare
                        ? (text) => {
                            apps.edit(text)
                            dialog('share')
                          }
                        : undefined
                    }
                    fork={writable ? fork : undefined}
                    apply={canSend ? apply : undefined}
                  />
                )}
                {canSend ? (
                  <Composer
                    key={'input:' + pid + ':' + session.id}
                    {...{ drafts, session, apply, busy }}
                    packages={apps.packages}
                    shortcut={(choice) => {
                      if (lock.current) return
                      apps.selectShortcut(choice)
                      dialog('commands')
                    }}
                    extras={
                      apps.canWrite ? <AppButton open={() => dialog('commands')} /> : undefined
                    }
                    agents={members}
                    setup={admin ? setupAgents : undefined}
                    local={profile.host === 'local'}
                    inputs={space.isError ? undefined : space.data?.inputs}
                    engines={engines}
                    follow={reading.exit}
                  />
                ) : (
                  <div className="banner">
                    {session.archived ? '已归档' : '只读访问'}
                    {writable && session.archived && restore(session)}
                  </div>
                )}
              </div>
            </>
          )}
        </main>
        {resize.right}
        {reference && (!overlay || (!modal && !resize.folded)) && (
          <Feature
            loading={<small role="status">加载对照…</small>}
            unavailable={
              <Sheet title="对照阅读" close={closeReference}>
                <p role="alert">此功能暂时无法加载。其他对话功能仍可使用。</p>
                <button onClick={closeReference}>关闭对照</button>
              </Sheet>
            }
          >
            <Reference
              key={pid + ':' + reference.id}
              {...{ host, agents, overlay, busy }}
              project={pid}
              session={reference}
              close={closeReference}
              open={() => open(reference.id)}
              insert={
                canSend
                  ? (text) => {
                      if (!drafts.insert) throw Error('当前草稿不可用。')
                      drafts.insert(text)
                      if (overlay) compare(undefined)
                    }
                  : undefined
              }
            />
          </Feature>
        )}
        {peek && (
          <aside className="right" id="vo-details">
            <div className="row between">
              <strong>对话详情</strong>
              <button aria-label="关闭详情" className="icon" onClick={() => show('closed')}>
                <PanelRight />
              </button>
            </div>
            {inspector}
          </aside>
        )}
        {!mobile && (
          <ToolRail
            {...utility}
            session={session}
            desktop={desktop ? () => desktop.toggle() : undefined}
            peek={peek}
            compare={() =>
              resize.folded ? resize.reveal() : reference ? closeReference() : dialog('compare')
            }
            comparing={!!reference && !resize.folded}
            details={() => {
              compare(undefined)
              if (narrow) dialog('details')
              else show(peek ? 'closed' : 'open')
            }}
            queue={() => session && more(session, 'queue')}
          />
        )}
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
        {modal && (
          <Sheet
            key={modal}
            title={modal === 'panel' ? (apps.title ?? titles.panel) : titles[modal]}
            side={modal === 'drawer'}
            focusOnOpen={modal === 'drawer' ? returnToRow : undefined}
            focusAfter={
              !mobile && (modal === 'organizeAgent' || modal === 'organizeChat')
                ? returnToRow
                : undefined
            }
            close={() => {
              if (modal !== 'requirements' || closeRequirements.current?.() !== false) dialog()
            }}
            error={error}
            busy={busy}
          >
            {modal === 'requirements' && requirements === 'shown' && (
              <Feature loading={<p role="status">加载需求空间…</p>}>
                <Requirements
                  key={pid}
                  {...{ host, project, seed }}
                  guard={closeRequirements}
                  close={() => dialog()}
                  start={(text) => {
                    if (!writable || lock.current) return
                    setPlanDraft(text)
                    start()
                  }}
                />
              </Feature>
            )}
            {(modal === 'apps' ||
              modal === 'activity' ||
              modal === 'commands' ||
              modal === 'share' ||
              modal === 'panel') &&
              apps.render(modal, dialog)}
            {modal === 'inbox' && writable && (
              <DecisionPanel
                {...{ inbox, sessions, apply, busy }}
                member={(id) =>
                  agents.find((a) => a.id === live.turns.find((t) => t.id === id)?.agentId)?.name
                }
                done={() => notify('已提交，执行结果请查看会话。')}
              />
            )}
            {modal === 'drawer' && sidebar}
            {modal === 'details' && inspector}
            {modal === 'compare' && (
              <>
                <small>仅查看本项目其他对话的文字。引用只会加入当前草稿。</small>
                {search}
                {active
                  .filter((s) => s.id !== sid && match(s.title, query))
                  .map((s) => (
                    <button
                      key={s.id}
                      disabled={busy || !sid || session?.archived}
                      onClick={() => {
                        if (!sid || session?.archived) return
                        resize.reveal()
                        compare({ project: pid, main: sid, other: s.id })
                        dialog()
                      }}
                    >
                      <MessageSquare />
                      <span className="grow cut">{s.title}</span>
                      <small>{s.turnCount} 轮</small>
                    </button>
                  ))}
                {!active.some((s) => s.id !== sid && match(s.title, query)) && (
                  <small role="status">没有其他可对照的对话</small>
                )}
              </>
            )}
            {modal === 'projects' && (
              <>
                {profile.personalProjects && (
                  <PersonalProjects
                    host={host}
                    current={pid}
                    defaultName={profile.projects[0]?.name}
                    changed={projectsChanged}
                  />
                )}
                {search}
                <ProjectRows
                  projects={profile.projects}
                  current={pid}
                  order={order}
                  query={query}
                  open={(p) => open('', p)}
                />
              </>
            )}
            {(modal === 'search' || modal === 'archive') && (
              <>
                {search}
                {modal === 'search' && (
                  <Lookup host={host} project={pid} query={query} locate={locate} />
                )}
                {rows.map((s) => (
                  <div key={s.id} className="row">
                    <button className="grow" onClick={() => open(s.id)}>
                      <MessageSquare />
                      <span className="cut">{s.title}</span>
                    </button>
                    {s.archived && writable && restore(s)}
                    {s.archived && admin && (
                      <button
                        className="icon danger"
                        title="彻底删除"
                        aria-label={'彻底删除 ' + s.title}
                        disabled={busy}
                        onClick={() => {
                          manage(s)
                          dialog('retention')
                        }}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                ))}
                {modal === 'search' &&
                  hits.map((t) => (
                    <button key={t.id} onClick={() => navigate(t.seq)}>
                      <small>#{t.seq}</small>
                      <span className="cut">{match(t.text, query) ? t.text : t.answer}</span>
                    </button>
                  ))}
                {!rows.length && (modal === 'archive' || !hits.length) && (
                  <small>
                    {modal === 'search' && query.trim()
                      ? '标题和已加载消息中没有匹配项'
                      : '暂无记录'}
                  </small>
                )}
              </>
            )}
            {modal === 'retention' && admin && target?.archived && (
              <Retention
                key={target.id}
                session={target}
                project={project.name}
                {...{ busy, apply }}
                back={() => dialog('archive')}
                deleted={() => {
                  if (sid === target.id) open('')
                  manage(undefined)
                  dialog('archive')
                  notify('对话已彻底删除。')
                }}
              />
            )}
            {modal === 'library' && personal && (
              <Feature>
                <Library
                  key={pid}
                  {...{ host, pid }}
                  user={profile.user.id}
                  session={canSend ? session : undefined}
                  insert={(text) => {
                    if (!drafts.insert) throw Error('当前对话暂时不可用。')
                    drafts.insert(text)
                    dialog()
                  }}
                  fork={fork}
                />
              </Feature>
            )}
            {modal === 'fork' && writable && (
              <>
                {source && (
                  <Excerpts
                    source={source}
                    change={setSource}
                    busy={busy}
                    text={quotation}
                    insert={(value) => {
                      quote(value)
                      requestAnimationFrame(() => {
                        const field = quotationField.current
                        field?.focus()
                        field?.setSelectionRange(0, 0)
                        if (field) field.scrollTop = 0
                      })
                    }}
                  />
                )}
                <label>
                  核对引用
                  <textarea
                    ref={quotationField}
                    rows={mobile ? 2 : 5}
                    value={quotation}
                    disabled={busy}
                    onChange={(e) => quote(e.target.value)}
                  />
                </label>
                <small className={canQuote || source?.selected.length ? '' : 'danger'}>
                  {bytes(quotation)} / 32000 字节 ·{' '}
                  {source?.selected.length
                    ? '请先插入或取消上方所选的片段。'
                    : canQuote
                      ? '新对话使用独立上下文。确认成员后，引用将放入新草稿。'
                      : '请填写有效内容并检查长度。'}
                </small>
                {requirements === 'shown' && (
                  <button
                    disabled={!canQuote || busy}
                    onClick={() => {
                      setSeed(quotation)
                      dialog('requirements')
                    }}
                  >
                    将核对后的引用转为需求
                  </button>
                )}
                <Start
                  initial={preferred?.id ?? 'steward'}
                  {...{ agents, apply, busy }}
                  blocked={!canQuote}
                  open={(newId) => {
                    drafts.data.set(newId, { text: quotation })
                    if (source) drafts.sources.set(newId, { id: source.id, seq: source.seq })
                    open(newId)
                  }}
                />
              </>
            )}
            {modal === 'firstMember' && personalApp && admin && (
              <>
                <small>当前仅启用了 Claude Code。先添加一位成员，再确认对话。</small>
                <button data-initial-focus disabled={busy} onClick={() => dialog('start')}>
                  选择已有成员
                </button>
                <AgentForm
                  initialEngine="claude"
                  onCreate={(id) => {
                    const member = cache
                      .getQueryData<Space>(['space', pid])
                      ?.agents.find((a) => a.id === id)
                    if (member) {
                      setPlanDraft(planDraft)
                      start(member)
                    } else notify('成员已创建。请刷新后选择新成员。')
                  }}
                  {...{ agents, apply, busy }}
                />
              </>
            )}
            {(modal === 'start' || modal === 'team') && intro && (
              <>
                <small>创建后草稿会放入输入框，确认发送前不会交给智能体。</small>
                <p className="outgoing-text">{intro}</p>
                {invalidIntro && (
                  <p role="alert" className="danger">
                    {invalidIntro}
                  </p>
                )}
              </>
            )}
            {modal === 'start' && (
              <>
                {admin && (
                  <button onClick={() => dialog('team')}>
                    <UsersRound />
                    从团队预设开始
                  </button>
                )}
                <Start
                  initial={subject?.id ?? 'steward'}
                  {...{ agents, apply, busy }}
                  blocked={!!invalidIntro}
                  open={openCreated}
                />
              </>
            )}
            {modal === 'team' && admin && (
              <Feature loading={<p role="status">加载团队预设…</p>}>
                <Teams
                  project={project.name}
                  {...{ agents, apply }}
                  busy={busy || !!invalidIntro}
                  open={openCreated}
                  engines={engines}
                  existing={() => {
                    select(preferred)
                    dialog('start')
                  }}
                />
              </Feature>
            )}
            {(modal === 'agent' || modal === 'edit' || modal === 'clone') && admin && (
              <AgentForm
                agent={modal === 'edit' ? subject : undefined}
                seed={modal === 'clone' ? subject : undefined}
                initialEngine={claudeOnly ? 'claude' : undefined}
                {...{ agents, apply, busy }}
              />
            )}
            {modal === 'rename' && target && <Rename session={target} {...{ apply, busy }} />}
            {(modal === 'members' || modal === 'clear') &&
              target &&
              writable &&
              (!latest || latest.archived ? (
                <p role="alert">对话已归档或不可用。</p>
              ) : modal === 'members' ? (
                <Roster
                  {...{ agents, apply, busy, latest }}
                  session={target}
                  acknowledge={() => {
                    manage(latest)
                    warn('')
                  }}
                />
              ) : (
                <>
                  <p style={{ overflowWrap: 'anywhere' }}>
                    将取消「{target.title}」中等待执行的 {target.queued}{' '}
                    条消息。正在执行的任务、暂停状态和历史记录会保留。
                  </p>
                  {!busy && !error && latest.turnCount !== target.turnCount && (
                    <small role="status">队列已变化，请返回重新核对。</small>
                  )}
                  <div className="actions">
                    <button disabled={busy} onClick={() => more(latest)}>
                      返回
                    </button>
                    <button
                      className="danger"
                      disabled={busy || latest.turnCount !== target.turnCount}
                      onClick={() =>
                        void apply(
                          {
                            type: 'session.clear',
                            id: target.id,
                            turnCount: target.turnCount,
                          },
                          () => notify('已取消排队消息'),
                        )
                      }
                    >
                      确认取消排队
                    </button>
                  </div>
                </>
              ))}
            {modal === 'queue' &&
              (latest ? (
                <Feature>
                  <QueuePanel
                    key={latest.id}
                    {...{ host, pid, agents, busy }}
                    session={latest}
                    apply={writable && !latest.archived ? apply : undefined}
                  />
                </Feature>
              ) : (
                <p role="alert">对话已不可用。</p>
              ))}
            {(modal === 'organizeAgent' || modal === 'organizeChat') && (
              <Organize
                who={
                  modal === 'organizeAgent'
                    ? agents.find((a) => a.id === subject?.id)
                    : active.find((s) => s.id === snapshot?.id)
                }
                settings={organization}
                agents={agents}
                sessions={active}
                done={(saved, key) => {
                  dialog(mobile ? 'drawer' : undefined, key)
                  if (!saved) notify('存储不可用，整理仅在当前窗口生效。')
                }}
              />
            )}
            {modal === 'more' && !target && <p role="alert">对话已不可用。</p>}
            {modal === 'more' && target && (
              <>
                <strong className="cut">{target.title}</strong>
                {target.id === sid && !target.archived && (
                  <button onClick={() => dialog('compare')}>
                    <Columns2 />
                    对照阅读
                  </button>
                )}
                {!target.archived && (
                  <button onClick={() => dialog('organizeChat')}>
                    <PanelsTopLeft />
                    整理对话
                  </button>
                )}
                <button onClick={() => open(target.id)}>
                  <MessageSquare />
                  打开对话
                </button>
                {!target.archived && (
                  <button onClick={() => more(target, 'queue')}>
                    <ListOrdered />
                    执行队列
                  </button>
                )}
                {writable &&
                  (target.archived ? (
                    restore(target)
                  ) : (
                    <>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void apply({ type: 'session.pin', id: target.id, value: !target.pinned })
                        }
                      >
                        <Pin />
                        {target.pinned ? '取消置顶' : '置顶对话'}
                      </button>
                      <button onClick={() => more(target, 'rename')}>
                        <Pencil />
                        重命名
                      </button>
                      <button
                        disabled={busy || target.active || !!target.queued}
                        onClick={() => more(target, 'members')}
                      >
                        <Users />
                        调整会话成员
                      </button>
                      {admin && target.agentIds.length === 1 && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            const source = agents.find((a) => a.id === target.agentIds[0])
                            if (source) {
                              select(source)
                              dialog('clone')
                            }
                          }}
                        >
                          <UsersRound />
                          另建独立成员
                        </button>
                      )}
                      {pause(target)}
                      {target.queued > 0 && (
                        <button
                          className="danger"
                          disabled={busy}
                          onClick={() => more(target, 'clear')}
                        >
                          <CircleX />
                          取消全部排队消息
                        </button>
                      )}
                      <button
                        disabled={target.active || !!target.queued}
                        onClick={() => more(target, 'reset')}
                      >
                        <RotateCcw />
                        重置上下文
                      </button>
                      <button
                        disabled={target.active || !!target.queued}
                        onClick={() =>
                          void apply(
                            { type: 'session.archive', id: target.id, value: true },
                            () => {
                              if (sid === target.id) open('')
                            },
                          )
                        }
                      >
                        <Archive />
                        归档对话
                      </button>
                      {(target.active || !!target.queued) && (
                        <small>执行或排队中的对话暂时不能调整成员、重置或归档。</small>
                      )}
                    </>
                  ))}
              </>
            )}
            {modal === 'reset' && target && (
              <>
                <p>
                  「{target.title}」的历史记录会保留。下次发送时，各成员将从全新的 SDK 上下文开始。
                </p>
                <div className="actions">
                  <button onClick={() => dialog()}>取消</button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void apply({ type: 'session.reset', id: target.id }, () =>
                        notify('已重置上下文'),
                      )
                    }
                  >
                    确认重置
                  </button>
                </div>
              </>
            )}
            {modal === 'nodeSetup' && !personalApp && admin && (
              <Feature loading={<small role="status">正在加载接入步骤…</small>}>
                <NodeSetup
                  project={project.id}
                  personal={personal && !!profile.personalProjects}
                  space={space.data}
                  stale={space.isError}
                  refreshing={space.isFetching}
                  refresh={() => void space.refetch({ cancelRefetch: false })}
                />
              </Feature>
            )}
            {modal === 'settings' && (
              <>
                <strong>
                  {profile.user.name} ·{' '}
                  {personalApp
                    ? '本机模式'
                    : profile.host === 'local'
                      ? '本地 Host'
                      : '服务端 Host'}
                </strong>
                <small>
                  {location.host} · {project.name} ·{' '}
                  {{ admin: '管理员', viewer: '只读成员', member: '成员' }[project.role]}
                </small>
                <label>
                  外观
                  <select value={theme} onChange={(e) => changeTheme(e.target.value)}>
                    <option value="system">跟随系统</option>
                    <option value="light">浅色</option>
                    <option value="dark">深色</option>
                  </select>
                </label>
                <div className="row wrap">
                  {PRESET_ACCENTS.map(({ name, color }) => (
                    <button
                      key={color}
                      className="swatch"
                      aria-label={name}
                      aria-pressed={accent === color}
                      style={{ background: color }}
                      onClick={() => changeAccent(color)}
                    >
                      {accent === color && <Check />}
                    </button>
                  ))}
                </div>
                <AppearanceEditor agents={space.data?.agents} />
                <label className="row">
                  <input
                    type="checkbox"
                    checked={requirements === 'shown'}
                    onChange={(e) => showRequirements(e.target.checked ? 'shown' : 'hidden')}
                  />
                  显示需求空间
                </label>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={trajectory === 'expanded'}
                    onChange={(e) => changeTrajectory(e.target.checked ? 'expanded' : 'collapsed')}
                  />
                  完成后展开执行步骤
                </label>
                <button onClick={() => dialog('archive')}>
                  <Archive />
                  已归档对话
                </button>
                <NodeOptions space={space.data} stale={space.isError} />
                {agentAction}
                {!personalApp && <DevicePanel key={project.id} host={host} project={project} />}
                <button className="danger" onClick={disconnect}>
                  {personalApp ? '退出 VibeOne' : '断开连接'}
                </button>
              </>
            )}
          </Sheet>
        )}
      </div>
    </AvatarProject>
  )
}
