import { useEffect, useRef, useState } from 'react'
import {
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Star,
  UserRoundCheck,
  LoaderCircle,
  ArrowUpRight,
} from 'lucide-react'
import type { Tab } from '../../apps/web/src/labels.ts'
import type { Modal as Dialog } from '../../apps/web/src/ui.tsx'
import './notification-view.css'

type Kind = 'assignment' | 'clarification' | 'review' | 'deadline' | 'following'
type Query = { kind: Kind | 'all'; unread: boolean; offset: number }
type Item = {
  id: number
  title: string
  requirement: string
  at: string
  read: boolean
  source:
    | { kind: 'review'; stage: keyof typeof stages; actor?: string }
    | { kind: 'assignment'; owner: boolean; tasks: number }
    | { kind: 'clarification'; count: number }
    | { kind: 'deadline'; due: string; tasks: number }
    | { kind: 'following'; actor: string; event: string }
}
type Page = {
  today: string
  unread: number
  all: number
  total: number
  offset: number
  through: number
  stamp: string
  items: Item[]
}
type Props = {
  Modal: typeof Dialog
  project: string
  feed: (q: Query) => { data?: Page; failed: boolean; reload: () => void }
  mark: (page: Page, row?: Item) => Promise<void>
  visit: (key: string, tab: Tab) => void
  eventName: (event: string) => string
}
const limit = 20
const labels = {
  assignment: '工作分派',
  clarification: '待澄清',
  review: '待评审',
  deadline: '截止提醒',
  following: '关注动态',
}
const glyphs = {
  assignment: UserRoundCheck,
  clarification: CircleHelp,
  review: ClipboardCheck,
  deadline: CalendarClock,
  following: Star,
}
const stages = {
  review: '方案评审',
  codeReview: '代码评审',
  acceptance: '需求验收',
  release: '发布审批',
  rollback: '回滚审批',
}
function describe(
  { source: s }: Item,
  today: string,
  eventName: Props['eventName'],
): [Tab, string] {
  switch (s.kind) {
    case 'review':
      return [
        s.stage === 'review' || s.stage === 'codeReview'
          ? 'design'
          : s.stage === 'acceptance'
            ? 'overview'
            : 'delivery',
        stages[s.stage] + (s.actor ? ' · ' + s.actor + ' 提交' : ''),
      ]
    case 'assignment':
      return [
        s.tasks ? 'tasks' : 'overview',
        [s.owner ? '你是需求负责人' : '', s.tasks ? '你有 ' + s.tasks + ' 项未完成任务' : '']
          .filter(Boolean)
          .join(' · '),
      ]
    case 'clarification':
      return ['overview', '有 ' + s.count + ' 个问题等待产品确认']
    case 'deadline':
      return [
        s.tasks ? 'tasks' : 'overview',
        (s.due < today ? '已逾期' : '今天截止') + ' · 需求截止日 ' + s.due,
      ]
    case 'following':
      return ['activity', s.actor + ' · ' + eventName(s.event)]
  }
}
const initial: Query = { kind: 'all', unread: false, offset: 0 }
export function NotificationList({ Modal, project, feed: useFeed, mark, visit, eventName }: Props) {
  const [query, setQuery] = useState<Query>(initial)
  const { data, failed, reload } = useFeed(query)
  const [bound, confirm] = useState<Page>()
  const [pending, wait] = useState<number | 'all'>()
  const [error, warn] = useState('')
  const holder = useRef<HTMLElement>(null)
  const busy = pending !== undefined
  function filter(next: Partial<Query>) {
    warn('')
    setQuery({ ...query, offset: 0, ...next })
  }
  useEffect(() => {
    if (data && data.offset && !data.items.length) setQuery((prev) => ({ ...prev, offset: 0 }))
  }, [data])
  function restore(index: number) {
    requestAnimationFrame(() => {
      const focusable = holder.current?.querySelectorAll<HTMLButtonElement>('.nt-open')
      const row =
        index >= 0 && focusable?.length
          ? focusable[Math.min(index, focusable.length - 1)]
          : undefined
      const dest = row ?? holder.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
      dest?.focus()
    })
  }
  async function acknowledge(page: Page, index?: number, tab?: Tab) {
    if (busy) return
    const row = index === undefined ? undefined : page.items[index]!
    if (row && tab && (row.read || failed)) {
      visit(row.requirement, tab)
      return
    }
    if (failed) return
    warn('')
    wait(row?.id ?? 'all')
    try {
      await mark(page, row)
      if (!holder.current) return
      if (row && tab) visit(row.requirement, tab)
      else {
        confirm(undefined)
        restore(index ?? -1)
      }
    } catch (err) {
      warn(err instanceof Error ? err.message : '未能标记已读，请重试。')
    } finally {
      wait(undefined)
    }
  }
  const fault = failed ? '通知更新失败，已暂停标记。' : error
  return (
    <section className="nt-list" aria-label="个人通知" ref={holder}>
      <div className="nt-controls">
        <div className="nt-segment">
          <button
            aria-pressed={!query.unread}
            disabled={busy}
            onClick={() => filter({ unread: false })}
          >
            全部 <b>{data?.all ?? '–'}</b>
          </button>
          <button
            aria-pressed={query.unread}
            disabled={busy}
            onClick={() => filter({ unread: true })}
          >
            未读 <b>{data?.unread ?? '–'}</b>
          </button>
        </div>
        <select
          aria-label="通知来源"
          disabled={busy}
          value={query.kind}
          onChange={(e) => filter({ kind: e.target.value as Query['kind'] })}
        >
          <option value="all">全部来源</option>
          {Object.entries(labels).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="outline small nt-all"
          disabled={failed || busy || !data?.unread}
          onClick={() => {
            warn('')
            confirm(data)
          }}
        >
          <CheckCheck size={15} aria-hidden />
          全部已读
        </button>
      </div>
      {fault && !bound && (
        <div role="alert" className="nt-error">
          {fault}
          <button
            className="link"
            onClick={() => {
              warn('')
              reload()
            }}
          >
            重新加载
          </button>
        </div>
      )}
      {!data && !failed && (
        <div className="nt-empty" role="status">
          <LoaderCircle size={20} aria-hidden />
          正在加载通知…
        </div>
      )}
      {data && !data.items.length && !failed && (
        <div className="nt-empty" role="status">
          <Bell size={22} aria-hidden />
          <strong>
            {!data.all ? '暂无通知' : query.kind !== 'all' ? '没有符合条件的通知' : '没有未读通知'}
          </strong>
          {!data.all ? (
            <p>分派、待办与关注的需求有变化时，会在这里提醒你。</p>
          ) : (
            <button className="link" onClick={() => filter(initial)}>
              查看全部通知
            </button>
          )}
        </div>
      )}
      {data?.items.map((row, index) => {
        const src = row.source
        const Icon = glyphs[src.kind]
        const [tab, description] = describe(row, data.today, eventName)
        const stamp = row.at
          .slice(row.at.slice(0, 4) === data.today.slice(0, 4) ? 5 : 0, 16)
          .replace('T', ' ')
        return (
          <article
            key={row.id}
            className={
              'nt-row ' +
              (row.read ? 'nt-read' : '') +
              ' ' +
              (src.kind === 'deadline' ? 'nt-due' : '')
            }
          >
            <button
              className="nt-open"
              aria-disabled={busy}
              onClick={() => void acknowledge(data, index, tab)}
            >
              <span className="nt-kind">
                <Icon size={16} aria-hidden />
                {labels[src.kind]}
              </span>
              <span className="nt-main">
                <span className="nt-title">
                  <code>{row.requirement}</code>
                  <strong>{row.title}</strong>
                  <ArrowUpRight size={13} aria-hidden />
                </span>
                <span className="nt-detail">{description}</span>
              </span>
              <span className="nt-when">
                <time dateTime={row.at} title={row.at}>
                  {stamp}
                </time>
                <span className="nt-state">{row.read ? '已读' : '未读'}</span>
              </span>
            </button>
            {!row.read && (
              <button
                className="nt-mark"
                aria-label={'标为已读 ' + row.requirement + ' ' + labels[src.kind]}
                aria-disabled={busy || failed}
                onClick={() => void acknowledge(data, index)}
              >
                <Check size={15} aria-hidden />
                {pending === row.id ? '提交中' : '标为已读'}
              </button>
            )}
          </article>
        )
      })}
      {data && data.total > limit && (
        <div className="nt-pages">
          <button
            className="icon"
            disabled={busy || !data.offset}
            aria-label="上一页"
            onClick={() => filter({ offset: Math.max(0, data.offset - limit) })}
          >
            <ChevronLeft size={16} />
          </button>
          <span>
            {data.offset + 1}–{data.offset + data.items.length} / {data.total}
          </span>
          <button
            className="icon"
            disabled={busy || data.offset + limit >= data.total}
            aria-label="下一页"
            onClick={() => filter({ offset: data.offset + limit })}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
      {bound && (
        <Modal
          title="全部标为已读"
          busy={busy}
          close={() => {
            if (!busy) {
              warn('')
              confirm(undefined)
            }
          }}
        >
          <div className="nt-confirm">
            <p>
              将你在「{project}」的 <strong>{bound.unread} 条</strong>
              未读通知标为已读，包含其他分页和筛选条件下的通知。
            </p>
            <p>之后收到的通知保留未读。此操作不会完成任务或通过评审。</p>
            {fault && (
              <div role="alert" className="nt-error">
                {fault}
              </div>
            )}
            <div>
              <button
                className="outline"
                disabled={busy}
                onClick={() => {
                  warn('')
                  confirm(undefined)
                }}
              >
                取消
              </button>
              <button
                className="primary"
                disabled={busy || failed}
                onClick={() => void acknowledge(bound)}
              >
                {busy ? '正在标记…' : '确认已读'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
