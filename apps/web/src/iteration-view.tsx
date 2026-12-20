import { useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Clock3,
  Flag,
  ListPlus,
  Plus,
  PencilLine,
  UsersRound,
} from 'lucide-react'
import { DependencyRisk } from './dependency-view.tsx'
import { stagesText, type Tab } from './labels.ts'
import type { Form } from './ui.tsx'
import type { Applied, IterationCommand } from '../../../packages/contracts/commands.ts'
import type {
  IterationSummary,
  IterationRow,
  IterationReport,
  IterationList,
  Backlog,
  Risk,
} from '../../../packages/contracts/iterations.ts'
import {
  iterationDays,
  maxIterationScope,
  maxOpenIterations,
} from '../../../packages/contracts/iteration-limits.ts'
import { Pages, Editor, AddToIteration, ResolveScope } from './iteration-forms.tsx'
import './iteration-view.css'

type Visit = (page: 'iterations' | 'work', id?: string, tab?: Tab) => void
export type Props = {
  Form: typeof Form
  useBacklog: (q: string, offset: number) => { data?: Backlog; error: unknown; reload: () => void }
  commit: (c: IterationCommand, key: string) => Promise<Applied>
  visit: Visit
  editable: boolean
  stale: boolean
  reload: () => void
}

type EditIntent =
  | { type: 'edit' | 'add' | 'close'; report: IterationReport }
  | { type: 'move'; report: IterationReport; row: IterationRow }
const riskNames: Record<Risk, string> = {
  prerequisite: '等待前置',
  owner: '负责人不可用',
  questions: '待澄清',
  prototype: '原型需修改',
  design: '方案已退回',
  build: '构建未通过',
  acceptance: '验收未通过',
  release: '发布异常',
  receipt: '发布结果待核对',
  observation: '观察条件未满足',
}
function range(row: IterationSummary) {
  return row.start === row.end ? row.start + ' · 里程碑' : row.start + ' 至 ' + row.end
}
function Phase({ row, today }: { row: IterationSummary; today: string }) {
  const delta = iterationDays(today, row.end)
  const remaining = row.total - row.delivered
  const warning = delta < 0 && remaining > 0
  const label =
    row.status === 'closed'
      ? '已结项'
      : delta < 0
        ? warning
          ? '超期 ' + -delta + ' 天'
          : '待结项'
        : today < row.start
          ? '未开始'
          : delta === 0
            ? '今天截止'
            : '剩 ' + delta + ' 天'
  return (
    <span className={'it-phase' + (row.status === 'closed' ? ' finished' : warning ? ' late' : '')}>
      <Clock3 size={13} aria-hidden />
      {label}
    </span>
  )
}
function Meter({ value, total, name }: { value: number; total: number; name: string }) {
  return (
    <span
      className="it-meter"
      role="progressbar"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={total || 1}
      aria-valuenow={value}
      aria-valuetext={total ? value + ' / ' + total : '暂无需求'}
    >
      <span style={{ width: (total ? (100 * value) / total : 0) + '%' }} />
    </span>
  )
}
function Unavailable({ reload }: { reload: () => void }) {
  return (
    <div role="alert" className="it-error">
      刷新失败，已暂停修改。
      <button type="button" className="link" onClick={reload}>
        重新加载
      </button>
    </div>
  )
}
function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="it-empty" role="status">
      <CalendarDays size={21} aria-hidden />
      {children}
    </div>
  )
}
export function IterationIndex({
  data,
  history,
  jump,
  ...props
}: Props & { data: IterationList; history: boolean; jump: (offset: number) => void }) {
  const { visit, editable, stale, reload } = props
  const [adding, show] = useState(false)
  const full = data.openCount >= maxOpenIterations
  return (
    <section className="it-board" aria-label="迭代排期">
      {stale && <Unavailable reload={reload} />}
      <div className="it-header">
        <div className="it-switch">
          <button type="button" aria-pressed={!history} onClick={() => visit('iterations')}>
            未结项 <b>{data.openCount}</b>
          </button>
          <button
            type="button"
            aria-pressed={history}
            onClick={() => visit('iterations', 'history')}
          >
            结项记录 <b>{data.closedCount}</b>
          </button>
        </div>
        {editable && (
          <button
            type="button"
            className="primary"
            disabled={stale || full}
            onClick={() => show(true)}
          >
            <Plus size={16} />
            新建迭代
          </button>
        )}
      </div>
      {editable && full && (
        <p className="it-muted">已达 {maxOpenIterations} 个未结项迭代，请先结项。</p>
      )}
      {data.items.map((row) => (
        <button key={row.id} className="it-summary" onClick={() => visit('iterations', row.id)}>
          <span className="it-summary-id">
            <strong>{row.name}</strong>
            <span>{row.goal}</span>
          </span>
          <span className="it-summary-date">
            <Phase row={row} today={data.today} />
            <span>{range(row)}</span>
          </span>
          <span className="it-summary-numbers">
            <span>
              <b>{row.delivered}</b> / {row.total} 已交付
            </span>
            <Meter value={row.delivered} total={row.total} name={row.name + '交付进度'} />
          </span>
          <ChevronRight size={16} aria-hidden />
        </button>
      ))}
      {data.items.length === 0 && (
        <Empty>
          {history
            ? '暂无结项记录。结项后可回顾当时的范围与结果。'
            : editable
              ? '还没有迭代。新建后可从需求池安排工作。'
              : '还没有迭代。产品负责人或管理员可以安排工作。'}
        </Empty>
      )}
      <Pages data={data} jump={jump} />
      {adding && editable && <Editor {...props} today={data.today} close={() => show(false)} />}
    </section>
  )
}

const options = ['all', 'open', 'blocked', 'late', 'done'] as const
type Selection = (typeof options)[number]
const names: Record<Selection, string> = {
  all: '全部',
  open: '未完成',
  blocked: '有阻塞',
  late: '已逾期',
  done: '已交付',
}
function matches(row: IterationRow, scope: Selection) {
  switch (scope) {
    case 'done':
      return row.stage === 'done'
    case 'open':
      return row.stage !== 'done'
    case 'blocked':
      return row.risks.length > 0
    case 'late':
      return row.late
    default:
      return true
  }
}
function Activity({
  row,
  visit,
  adjust,
}: {
  row: IterationRow
  visit: Visit
  adjust?: (r: IterationRow) => void
}) {
  const relevant: Tab =
    row.risks.includes('prototype') || row.risks.includes('design')
      ? 'design'
      : row.stage === 'release' || row.stage === 'observation' || row.risks.includes('build')
        ? 'delivery'
        : 'overview'
  return (
    <div className="it-item">
      <button className="it-open" onClick={() => visit('work', row.id, relevant)} type="button">
        <span className="it-lead">
          <span className="it-id">
            <code>{row.id}</code>
            <b>P{row.priority}</b>
          </span>
          <strong>{row.title}</strong>
          {(row.late || row.risks.length > 0) && (
            <span className="it-alerts">
              {row.late && (
                <span className="it-danger">
                  <Clock3 size={12} aria-hidden />
                  已逾期
                </span>
              )}
              {row.risks.map((r) => (
                <span key={r} className="it-warning">
                  <CircleAlert size={12} aria-hidden />
                  {r === 'prerequisite' && row.waiting ? (
                    <DependencyRisk waiting={row.waiting} />
                  ) : (
                    riskNames[r]
                  )}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="it-owner">
          <UsersRound size={13} aria-hidden />
          {row.ownerName}
        </span>
        <span className="it-due">{row.due ?? '未设截止日'}</span>
        <span className={'it-stage' + (row.stage === 'done' ? ' finished' : '')}>
          {row.stage === 'done' && <Check size={14} aria-hidden />}
          {stagesText[row.stage]}
        </span>
      </button>
      {adjust && row.stage !== 'done' && (
        <button
          type="button"
          aria-label={'调整排期 ' + row.id}
          title="调整排期"
          className="icon"
          onClick={() => adjust(row)}
        >
          <ArrowLeftRight size={16} />
        </button>
      )}
    </div>
  )
}
function Milestone({ report }: { report: IterationReport }) {
  const { plan, closed, today } = report
  const day = closed?.at.slice(0, 10) ?? today
  const span = iterationDays(plan.start, plan.end) + 1
  const elapsed = Math.max(0, Math.min(span, iterationDays(plan.start, day)))
  return (
    <div className="it-milestone">
      <div className="it-main">
        <div className="it-strip">
          <Phase row={plan} today={today} />
          <span>
            <CalendarDays size={14} aria-hidden />
            {range(plan)}
          </span>
        </div>
        <h2>{plan.name}</h2>
        <p>{plan.goal}</p>
      </div>
      <div className="it-numbers">
        <div>
          <span>已交付</span>
          <span>
            <b>{plan.delivered}</b> / {plan.total} 项
          </span>
        </div>
        <Meter value={plan.delivered} total={plan.total} name="交付进度" />
        <div>
          <span>已过整天</span>
          <span>
            <b>{elapsed}</b> / {span} 天
          </span>
        </div>
        <Meter value={elapsed} total={span} name="时间进度" />
      </div>
    </div>
  )
}
export function IterationDetail({
  report,
  team,
  ...props
}: Props & { report: IterationReport; team?: ReactNode }) {
  const { editable, visit, stale, reload } = props
  const { plan, rows, closed } = report
  const [intent, open] = useState<EditIntent>()
  const [scope, choose] = useState<Selection>('all')
  const [owner, filter] = useState('')
  const [q, search] = useState('')
  const canWrite = editable && !closed
  const expired = report.today > plan.end
  const namesById = new Map(rows.map((row) => [row.owner, row.ownerName]))
  const found = rows.filter(
    (row) =>
      matches(row, scope) &&
      (!owner || row.owner === owner) &&
      (row.id + ' ' + row.title).toLowerCase().includes(q.trim().toLowerCase()),
  )
  function reset() {
    choose('all')
    filter('')
    search('')
  }
  const dialog = {
    ...props,
    close: () => open(undefined),
    stale:
      stale ||
      !!closed ||
      intent?.report.plan.version !== plan.version ||
      (intent?.type === 'add' && expired) ||
      (intent?.type === 'close' && intent.report.snapshot !== report.snapshot),
  }
  return (
    <section className="it-board" aria-label="迭代详情">
      {stale && <Unavailable reload={reload} />}
      <div className="it-header">
        <button
          className="link"
          type="button"
          onClick={() => visit('iterations', closed ? 'history' : undefined)}
        >
          <ArrowLeft size={15} />
          {closed ? '结项记录' : '全部迭代'}
        </button>
        {canWrite && (
          <div className="it-tools">
            <button
              type="button"
              className="outline"
              disabled={stale}
              onClick={() => open({ type: 'edit', report })}
            >
              <PencilLine size={14} />
              调整迭代
            </button>
            <button
              type="button"
              className="outline"
              disabled={stale}
              onClick={() => open({ type: 'close', report })}
            >
              <Flag size={14} />
              结项
            </button>
          </div>
        )}
      </div>
      <Milestone report={report} />
      {team}
      {closed && (
        <div className="it-closed">
          <div>
            <CheckCheck size={15} aria-hidden /> {closed.by.name} 于{' '}
            {closed.at.slice(0, 16).replace('T', ' ')} UTC 结项
          </div>
          <p>{closed.reason}</p>
          {closed.destination ? (
            <button className="link" onClick={() => visit('iterations', closed.destination!.id)}>
              未完成的 {rows.length - plan.delivered} 项已转入「{closed.destination.name}」
              <ArrowRight size={14} />
            </button>
          ) : (
            plan.delivered < rows.length && (
              <p>未完成的 {rows.length - plan.delivered} 项已退回待排期。</p>
            )
          )}
          <p className="it-muted">下方为结项时的记录，点击需求可查看最新进展。</p>
        </div>
      )}
      <div className="it-header">
        <h3>
          迭代范围 <small>{rows.length} 项</small>
        </h3>
        {canWrite && (
          <button
            type="button"
            className="primary"
            disabled={stale || expired || rows.length >= maxIterationScope}
            onClick={() => open({ type: 'add', report })}
          >
            <ListPlus size={16} />
            排入需求
          </button>
        )}
      </div>
      {canWrite && expired && (
        <p className="it-muted">已过结束日期。可转出、结项或先调整日期再排入新需求。</p>
      )}
      {canWrite && rows.length >= maxIterationScope && (
        <p className="it-muted">本期已达 {maxIterationScope} 项上限。</p>
      )}
      {rows.length > 0 ? (
        <>
          <div className="it-refine">
            <div className="it-switch">
              {options.map((opt) => (
                <button
                  type="button"
                  key={opt}
                  aria-pressed={scope === opt}
                  onClick={() => choose(opt)}
                >
                  {names[opt]} <b>{rows.filter((r) => matches(r, opt)).length}</b>
                </button>
              ))}
            </div>
            <div className="it-filters">
              <select
                aria-label="按负责人筛选"
                value={owner}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">全部负责人</option>
                {owner && !namesById.has(owner) && (
                  <option value={owner}>原负责人不在当前范围</option>
                )}
                {[...namesById].map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} · {id}
                  </option>
                ))}
              </select>
              <input
                type="search"
                placeholder="搜索标题或编号"
                aria-label="搜索迭代需求"
                maxLength={180}
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </div>
          </div>
          <div className={'it-items' + (canWrite ? ' writable' : '')}>
            <div className="it-columns" aria-hidden="true">
              <span>需求</span>
              <span>负责人</span>
              <span>需求截止日</span>
              <span>阶段</span>
            </div>
            {found.map((row) => (
              <Activity
                key={row.id}
                row={row}
                visit={visit}
                adjust={canWrite && !stale ? () => open({ type: 'move', report, row }) : undefined}
              />
            ))}
          </div>
          {found.length === 0 && (
            <Empty>
              没有符合条件的需求。
              <button type="button" className="link" onClick={reset}>
                清除筛选
              </button>
            </Empty>
          )}
          <p className="it-legend">
            仅统计已交付的需求。未完成项超过需求截止日或迭代结束日即为逾期。阻塞与逾期可能重叠。
          </p>
        </>
      ) : (
        <Empty>
          {canWrite ? '尚未排入需求。可按需求编号或标题选择待交付工作。' : '本次迭代没有排入需求。'}
        </Empty>
      )}
      {editable && intent?.type === 'edit' && (
        <Editor {...dialog} row={intent.report.plan} today={intent.report.today} />
      )}
      {editable && intent?.type === 'add' && <AddToIteration {...dialog} report={intent.report} />}
      {editable && (intent?.type === 'move' || intent?.type === 'close') && (
        <ResolveScope
          {...dialog}
          report={intent.report}
          row={intent.type === 'move' ? intent.row : undefined}
        />
      )}
    </section>
  )
}
