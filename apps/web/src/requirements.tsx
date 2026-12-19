import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useVisibleTab } from './visible-tab.ts'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  Sparkles,
  Star,
} from 'lucide-react'
import { allowed, stages, type Stage, type Task } from '../../../packages/contracts/model.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import { failure, useApp, useEndpoint, usePage } from './api.ts'
import { age, tabLabels, type Tab } from './labels.ts'
import {
  Empty,
  Filters,
  Icon,
  MemberName,
  MenuButton,
  Pager,
  Priority,
  SearchBox,
  Status,
  Waiting,
} from './ui.tsx'
import { useHandover, WorkHandoverButton } from './ownership.tsx'
import { DefinitionForm } from './forms.tsx'
import {
  Activity,
  blocked,
  NextStep,
  Overview,
  Planning,
  Tasks,
  type DetailProps,
} from './work.tsx'
import { Agents, QueueRun } from './agents.tsx'
import { Delivery } from './delivery.tsx'
import './assignment.css'

const steps: [string, string, Tab][] = [
  ['需求', '需求', 'overview'],
  ['设计', '设计', 'design'],
  ['方案评审', '评审', 'design'],
  ['开发', '开发', 'tasks'],
  ['代码评审', '审查', 'design'],
  ['验收', '验收', 'overview'],
  ['发布', '发布', 'delivery'],
  ['观察', '观察', 'delivery'],
]
function Rail({ stage, visit }: { stage: Stage; visit: (t: Tab) => void }) {
  const current = stages.indexOf(stage)
  return (
    <div className="rail" aria-label="需求阶段">
      {steps.map(([label, short, target], i) => (
        <button
          key={label}
          title={label}
          aria-current={i === current ? 'step' : undefined}
          onClick={() => visit(target)}
          className={i < current ? 'past' : i === current ? 'current' : ''}
        >
          <i aria-hidden="true">{i < current ? <Check size={12} strokeWidth={3} /> : i + 1}</i>
          <span className="full-label">{label}</span>
          <span className="short-label">{short}</span>
        </button>
      ))}
    </div>
  )
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })
function Back() {
  const { go } = useApp()
  return (
    <span className="mobile">
      <Icon icon={ChevronLeft} label="返回列表" onClick={() => go('work')} />
    </span>
  )
}
type HandoverAction = { handover?: () => void }
function Document({ data, handover }: DetailProps & HandoverAction) {
  const { current, ws, go, apply, notify } = useApp()
  const [modal, open] = useState<ReactNode>(),
    [saving, save] = useState(false)
  const { item } = data,
    tab = current.tab,
    followed = ws.favorites.includes(item.id)
  const [showFindings, requestFindings] = useState(false)
  const tabs = useVisibleTab(tab)
  const visit = (tab: Tab) => go('work', item.id, tab)
  function queue(task?: Task, instruction?: string) {
    open(
      <QueueRun
        item={item}
        instruction={instruction}
        task={task}
        runtime={data.runtime}
        close={() => open(null)}
      />,
    )
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.id)
      notify('已复制编号')
    } catch {
      notify('请手动复制编号 ' + item.id)
    }
  }
  async function toggle() {
    save(true)
    try {
      await apply({ type: 'favorite.set', id: item.id, active: !followed })
      notify(followed ? '已取消关注' : '已关注需求')
    } catch (err) {
      notify(failure(err))
    } finally {
      save(false)
    }
  }
  return (
    <>
      <div className="crumb">
        <Back />
        <span className="section-name">需求池</span>
        <ChevronRight size={14} />
        <code>{item.id}</code>
        <Icon icon={Copy} label="复制编号" onClick={copy} />
        <span className="grow" />
        <Icon
          icon={Star}
          label={followed ? '取消关注' : '关注'}
          active={followed}
          disabled={saving}
          onClick={toggle}
        />
        <button
          className="outline small"
          onClick={() => (blocked(data) || item.stage === 'done' ? visit('agents') : queue())}
        >
          <Sparkles size={15} />
          AI 协作
        </button>
      </div>
      <div className="scroll paper">
        <div className="content">
          <div className="heading">
            <h1>{item.title}</h1>
            <NextStep
              data={data}
              viewFindings={() => {
                requestFindings(true)
                visit('design')
              }}
            />
          </div>
          <div className="meta">
            <Status stage={item.stage} />
            <Priority level={item.priority} />
            <MemberName id={item.owner} />
            {item.due && (
              <span title={item.due}>
                <CalendarDays size={15} />
                {dateFormat.format(new Date(item.due + 'T00:00:00'))}
              </span>
            )}
          </div>
          <Rail stage={item.stage} visit={visit} />
          <div className="tabs" ref={tabs}>
            {(Object.keys(tabLabels) as Tab[]).map((t) => (
              <button
                key={t}
                aria-current={tab === t ? 'page' : undefined}
                className={tab === t ? 'selected' : ''}
                onClick={() => visit(t)}
              >
                {tabLabels[t]}
                {t === 'tasks' && <small className="counter">{item.tasks.length}</small>}
              </button>
            ))}
          </div>
          {blocked(data) && tab !== 'agents' && (
            <div className="note info list-actions">
              AI 执行期间暂停需求变更。
              <button className="link" onClick={() => visit('agents')}>
                查看执行
                <ChevronRight size={13} />
              </button>
            </div>
          )}
          {tab === 'overview' ? (
            <Overview data={data} handover={handover} />
          ) : tab === 'design' ? (
            <Planning
              data={data}
              showFindings={showFindings}
              viewed={requestFindings}
              assist={(instruction) => queue(undefined, instruction)}
            />
          ) : tab === 'tasks' ? (
            <Tasks data={data} collaborate={queue} />
          ) : tab === 'agents' ? (
            <Agents data={data} queue={queue} />
          ) : tab === 'delivery' ? (
            <Delivery data={data} />
          ) : (
            <Activity data={data} />
          )}
        </div>
      </div>
      {modal}
    </>
  )
}
function Body({ id, handover }: { id: string } & HandoverAction) {
  const { current } = useApp()
  const { data, error, refetch } = useEndpoint<Detail>(
    '/requirements/' + id,
    current.tab === 'delivery' ? 20_000 : undefined,
  )
  if (!data)
    return (
      <>
        <div className="crumb">
          <Back />
          {id}
        </div>
        <Waiting error={error} retry={refetch} />
      </>
    )
  return (
    <>
      <Document data={data} handover={handover} />
      {error && (
        <div className="error" role="alert">
          {failure(error)} <button onClick={() => void refetch()}>重试</button>
        </div>
      )}
    </>
  )
}
type Filter = 'active' | 'all' | 'following' | 'mine'
export function Requirements() {
  const { go, current, ws } = useApp()
  const [q, search] = useState(''),
    [scope, set] = useState<Filter>('active'),
    [adding, show] = useState(false)
  const page = usePage('requirement', scope, q)
  const rows = useRef<HTMLDivElement>(null)
  const canCreate = allowed(ws.member, 'product')
  const handover = useHandover()
  const id = current.id ?? page.data?.items[0]?.id
  const offset = page.data?.offset
  useEffect(() => {
    if (rows.current) rows.current.scrollTop = 0
  }, [q, scope, offset])
  useEffect(() => {
    const box = rows.current
    if (!box || !current.id) return
    const selected = box.querySelector<HTMLButtonElement>('.chosen')
    if (selected && box.offsetWidth) {
      const a = selected.getBoundingClientRect(),
        b = box.getBoundingClientRect()
      if (a.top < b.top || a.bottom > b.bottom) selected.scrollIntoView({ block: 'nearest' })
    }
  }, [current.id, offset])
  function create() {
    set('active')
    search('')
    page.jump(0)
    show(true)
  }
  return (
    <>
      <section className="queue" aria-label="需求列表">
        <div className="queue-head">
          <div className="row">
            <MenuButton />
            <h2>需求池</h2>
            <small className="counter">{page.data?.total ?? '–'}</small>
            <span className="grow" />
            {canCreate && <WorkHandoverButton compact open={() => handover.open({})} />}
            {canCreate && (
              <button className="primary small" onClick={create}>
                <Plus size={15} />
                新建
              </button>
            )}
          </div>
          <SearchBox value={q} change={search} />
          <Filters
            options={{ active: '进行中', all: '全部', following: '已关注', mine: '我负责' }}
            value={scope}
            change={(next) => {
              if (next !== scope && (next === 'mine' || scope === 'mine') && current.id) go('work')
              set(next)
            }}
          />
        </div>
        <div className="scroll rows" ref={rows}>
          {page.error || !page.data ? (
            <Waiting error={page.error} retry={page.refetch} />
          ) : page.data.items.length ? (
            page.data.items.map((i) => (
              <button
                key={i.id}
                className={'item' + (id === i.id ? ' chosen' : '')}
                aria-current={id === i.id ? 'true' : undefined}
                onClick={() => go('work', i.id, i.assignment?.open ? 'tasks' : 'overview')}
              >
                <div>
                  <code>{i.id}</code>
                  <time>{age(i.updatedAt)}</time>
                </div>
                <strong>{i.title}</strong>
                <div>
                  <Status stage={i.stage} />
                  <Priority level={i.priority} />
                  <span className="grow" />
                  <MemberName id={i.owner} avatarOnly />
                </div>
                {i.assignment && (
                  <span className="mine-note">
                    {i.assignment.owner ? '需求负责人' : ''}
                    {i.assignment.open > 0 && (
                      <>
                        {i.assignment.owner ? ' · ' : ''}任务 {i.assignment.open} 项 ·{' '}
                        {i.stage === 'development'
                          ? '就绪 ' + i.assignment.ready + ' 项'
                          : '待开工'}
                      </>
                    )}
                  </span>
                )}
              </button>
            ))
          ) : (
            <Empty>
              {q
                ? '没有匹配的需求'
                : scope === 'following'
                  ? '还没有关注的需求'
                  : scope === 'mine'
                    ? '暂无我负责的工作'
                    : '这里暂时没有需求'}
            </Empty>
          )}
        </div>
        <Pager page={page.data} jump={page.jump} />
      </section>
      <main className="detail">
        {id ? (
          <Body
            key={id}
            id={id}
            handover={canCreate ? () => handover.open({ requirement: id }) : undefined}
          />
        ) : page.isPending ? (
          <Waiting />
        ) : (
          <Empty
            action={
              canCreate && (
                <button className="outline small" onClick={create}>
                  <Plus size={14} />
                  新建需求
                </button>
              )
            }
          >
            {q || scope === 'following' || scope === 'mine'
              ? '切换筛选条件或清空搜索。'
              : '从左边选择需求，或去收件箱整理新反馈。'}
          </Empty>
        )}
      </main>
      {handover.dialog}
      {adding && <DefinitionForm close={() => show(false)} />}
    </>
  )
}
