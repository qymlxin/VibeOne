import { useMemo, useState } from 'react'
import {
  Archive,
  ChevronRight,
  ClipboardList,
  Ellipsis,
  Inbox,
  LibraryBig,
  ListOrdered,
  MessageCircle,
  MessagesSquare,
  PanelsTopLeft,
  PanelLeftClose,
  Columns2,
  PanelRight,
  Pencil,
  Plus,
  Puzzle,
  Search,
  Settings,
  SquarePen,
  Users,
  UsersRound,
} from 'lucide-react'
import { Avatar } from './avatar.tsx'
import { engineName, type Project, type Agent, type Session } from './host.ts'
import { Monogram } from './switcher.tsx'
import { DisplayList, organized, type Organization } from './organize.tsx'
import { Brand } from './ui.tsx'

type Destination =
  | 'requirements'
  | 'projects'
  | 'settings'
  | 'search'
  | 'archive'
  | 'inbox'
  | 'library'
  | 'apps'
  | 'team'
type Tools = {
  writable: boolean
  personal: boolean
  pending: boolean
  dialog: (to: Destination) => void
}
type NavigationProps = Tools & {
  requirements: boolean
  admin: boolean
  home: boolean
  user: string
  project: Project
  active: Session[]
  agents: Agent[]
  sid?: string
  mobile: boolean
  expanded: boolean
  expand: (value: boolean) => void
  start: (a?: Agent) => void
  edit: (a?: Agent) => void
  arrange: (a: Agent) => void
  organization: Organization
  homepage: () => void
  open: (id: string) => void
  more: (s: Session) => void
  team: string
  setTeam: (mode: string) => void
  online: boolean
  notice: (message: string) => void
}

export function Utilities({ writable, personal, pending, dialog }: Tools) {
  return (
    <>
      {writable && (
        <button
          className="icon"
          aria-label="我的待办"
          title="我的待办"
          onClick={() => dialog('inbox')}
        >
          <Inbox />
          {pending && <span className="pending-dot" aria-label="有待处理请求" />}
        </button>
      )}
      <button
        className="icon"
        title="项目插件"
        aria-label="项目插件"
        onClick={() => dialog('apps')}
      >
        <Puzzle />
      </button>
      {personal && (
        <button
          title="个人资料库"
          className="icon"
          aria-label="个人资料库"
          onClick={() => dialog('library')}
        >
          <LibraryBig />
        </button>
      )}
    </>
  )
}

export function ToolRail({
  session,
  desktop,
  details,
  compare,
  comparing,
  peek,
  queue,
  ...tools
}: Tools & {
  session?: Session
  desktop?: () => void
  details: () => void
  queue: () => void
  compare: () => void
  comparing: boolean
  peek: boolean
}) {
  return (
    <div className="workspace-utilities" role="group" aria-label="对话工具">
      {desktop && (
        <button
          title="本机工具 · ⌘/Ctrl J"
          className="icon"
          aria-label="本机工具"
          onClick={desktop}
        >
          <PanelsTopLeft />
        </button>
      )}
      <Utilities {...tools} />
      {session && (
        <>
          <span className="rail-rule" />
          {!session.archived && (
            <button title="执行队列" aria-label="查看执行队列" className="icon" onClick={queue}>
              <ListOrdered />
              {!!session.queued && <b>{session.queued}</b>}
            </button>
          )}
          {!session.archived && (
            <button
              title="对照阅读"
              className="icon"
              aria-label="对照阅读"
              aria-pressed={comparing}
              onClick={compare}
            >
              <Columns2 />
            </button>
          )}
          <button
            title="对话详情"
            className="icon"
            aria-label="对话详情"
            aria-pressed={peek}
            onClick={details}
          >
            <PanelRight />
          </button>
        </>
      )}
    </div>
  )
}

const channels = [
  ['all', '全部'],
  ['solo', '单聊'],
  ['group', '群聊'],
] as const
export function Navigation(props: NavigationProps) {
  const {
    sid,
    admin,
    personal,
    writable,
    active,
    agents,
    home,
    user,
    project,
    mobile,
    expanded,
    expand,
    start,
    edit,
    homepage,
    open,
    more,
    dialog,
    team,
    setTeam,
  } = props
  const [filter, choose] = useState<(typeof channels)[number][0]>('all')
  const people = team === 'people'
  const peopleById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents])
  const visible = active.filter(
    (s) => filter === 'all' || s.agentIds.length > 1 === (filter === 'group'),
  )
  function switchTo(mode: string) {
    setTeam(mode)
    if (!expanded) expand(true)
    if (!mobile && home && mode === 'chats') open('')
  }
  const peopleList = organized(agents, props.organization)
  function chat(s: Session) {
    const group = s.agentIds.length > 1
    const primary = peopleById.get(s.agentIds[0]!)
    const detail = group ? s.agentIds.length + ' 位成员' : primary?.name || '成员'
    return (
      <div
        className={'row navitem thread-row ' + (s.id === sid ? 'selected' : '')}
        key={s.id}
        onContextMenu={(e) => {
          e.preventDefault()
          more(s)
        }}
      >
        <button
          className="grow"
          aria-current={s.id === sid ? 'page' : undefined}
          onClick={() => open(s.id)}
          title={s.title}
        >
          {group ? (
            <span className="group-badge">
              <Users />
            </span>
          ) : primary ? (
            <Avatar agent={primary} />
          ) : (
            <MessageCircle />
          )}
          <span className="vo-description">
            <span className="cut">{s.title}</span>
            <small className="cut">
              {detail} ·{' '}
              {s.active
                ? '执行中'
                : s.paused
                  ? '暂停中'
                  : s.queued
                    ? s.queued + ' 条排队'
                    : s.turnCount
                      ? s.turnCount + ' 轮'
                      : '新对话'}
            </small>
          </span>
        </button>
        {s.active && <i aria-label="执行中" className="active-indicator" />}
        <button
          className="icon"
          data-arrange={'s:' + s.id}
          title="管理对话"
          aria-label={'管理 ' + s.title}
          onClick={() => more(s)}
        >
          <Ellipsis />
        </button>
      </div>
    )
  }
  function agent(a: Agent) {
    return (
      <div
        className="row navitem thread-row"
        key={a.id}
        onContextMenu={(e) => {
          e.preventDefault()
          props.arrange(a)
        }}
      >
        <button
          className="grow"
          title={a.role}
          aria-label={a.name}
          onClick={() => {
            const solo = active.find((s) => s.agentIds.length === 1 && s.agentIds[0] === a.id)
            if (solo) open(solo.id)
            else if (writable) start(a)
            else props.notice('暂无可查看的单聊。')
          }}
        >
          <Avatar agent={a} />
          <span className="vo-description">
            <span className="cut">{a.name}</span>
            <small className="cut">
              {engineName[a.engine]} · {a.role}
            </small>
          </span>
        </button>
        {admin && !a.fixed && (
          <button
            className="icon"
            aria-label={'编辑 ' + a.name}
            title="编辑成员"
            onClick={() => edit(a)}
          >
            <Pencil />
          </button>
        )}
        <button
          className="icon"
          title="整理成员"
          aria-label={'整理成员 ' + a.name}
          data-arrange={'a:' + a.id}
          onClick={() => props.arrange(a)}
        >
          <Ellipsis />
        </button>
      </div>
    )
  }
  return (
    <nav aria-label="项目导航" className="vo-navigation">
      <div className="vo-rail">
        <button
          className={'icon vo-home' + (home ? ' selected' : '')}
          aria-label="首页"
          title="VibeOne 首页"
          onClick={homepage}
        >
          <Brand />
        </button>
        <button
          className="icon"
          aria-pressed={!home && !people}
          title="对话"
          aria-label="对话列表"
          onClick={() => switchTo('chats')}
        >
          <MessagesSquare />
        </button>
        <button
          className="icon"
          aria-pressed={people}
          title="项目成员"
          aria-label="成员目录"
          onClick={() => switchTo('people')}
        >
          <UsersRound />
        </button>
        {props.requirements && !expanded && (
          <button
            className="icon"
            title="需求空间"
            aria-label="需求空间"
            onClick={() => dialog('requirements')}
          >
            <ClipboardList />
          </button>
        )}
        <button
          className="icon"
          aria-label="已归档对话"
          title="已归档对话"
          onClick={() => dialog('archive')}
        >
          <Archive />
        </button>
        {mobile && (
          <>
            <span className="rail-rule" />
            <Utilities
              personal={personal}
              writable={writable}
              pending={props.pending}
              dialog={dialog}
            />
          </>
        )}
        <span className="grow" />
        <button
          className="icon"
          title={user + ' · 设置'}
          aria-label="设置"
          onClick={() => dialog('settings')}
        >
          <Settings />
        </button>
      </div>
      {expanded && (
        <div className="vo-sessions">
          <div className="row vo-title">
            <h2 className="grow">{people ? '项目成员' : '对话'}</h2>
            {writable && (
              <button
                className="icon"
                title="新建对话 · ⌘/Ctrl N"
                aria-label="新建对话"
                onClick={() => start()}
              >
                <SquarePen />
              </button>
            )}
            {admin && people && (
              <button
                className="icon"
                title="创建成员"
                aria-label="创建成员"
                onClick={() => edit()}
              >
                <Plus />
              </button>
            )}
            {!mobile && (
              <button
                title="收起导航 · ⌘/Ctrl B"
                className="icon"
                aria-label="收起导航"
                onClick={() => expand(false)}
              >
                <PanelLeftClose />
              </button>
            )}
          </div>
          <button className="vo-space" onClick={() => dialog('projects')} aria-label="选择项目">
            <Monogram project={project} />
            <i className={props.online ? 'online' : ''} />
            <span className="cut">{project.name}</span>
            <ChevronRight size={13} />
          </button>
          {props.requirements && (
            <button className="vo-requirements" onClick={() => dialog('requirements')}>
              <ClipboardList />
              <span className="grow">需求空间</span>
              <ChevronRight size={13} />
            </button>
          )}
          <button className="vo-find" aria-label="搜索" onClick={() => dialog('search')}>
            <Search />
            <span className="grow">搜索对话</span>
            <kbd>⌘ K</kbd>
          </button>
          {!people && (
            <div className="vo-channels" role="group" aria-label="对话类型">
              {channels.map(([id, name]) => (
                <button key={id} aria-pressed={filter === id} onClick={() => choose(id)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="navscroll">
            {people ? (
              <>
                {admin && (
                  <button className="vo-preset" onClick={() => dialog('team')}>
                    <UsersRound />
                    团队预设
                  </button>
                )}
                <DisplayList people items={peopleList} render={agent} />
              </>
            ) : (
              <>
                <DisplayList items={organized(visible, props.organization)} render={chat} />
                {!visible.length && (
                  <div className="vo-no-rows">
                    {filter === 'group' ? '暂无群聊' : filter === 'solo' ? '暂无单聊' : '暂无对话'}
                  </div>
                )}
                <section>
                  <h4>
                    <button onClick={() => switchTo('people')} className="grow">
                      项目成员 <ChevronRight size={13} />
                    </button>
                    {admin && (
                      <>
                        <button
                          className="icon"
                          title="团队预设"
                          aria-label="团队预设"
                          onClick={() => dialog('team')}
                        >
                          <UsersRound />
                        </button>
                        <button
                          className="icon"
                          title="创建成员"
                          aria-label="创建成员"
                          onClick={() => edit()}
                        >
                          <Plus />
                        </button>
                      </>
                    )}
                  </h4>
                  {[
                    ...peopleList.pinned,
                    ...agents.filter((a) => !props.organization.entries.get('a:' + a.id)?.pinned),
                  ]
                    .slice(0, 3)
                    .map(agent)}
                  {agents.length > 3 && (
                    <button className="vo-more" onClick={() => switchTo('people')}>
                      查看全部 {agents.length} 名成员
                    </button>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </nav>
  )
}
