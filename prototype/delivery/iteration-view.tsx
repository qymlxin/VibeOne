import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Flag,
  ListPlus,
  Plus,
  PencilLine,
  Unlink,
  UsersRound,
} from 'lucide-react'
import { stagesText, type Tab } from '../../apps/web/src/labels.ts'
import type { Form } from '../../apps/web/src/ui.tsx'
import type { Applied, IterationCommand } from '../../packages/contracts/commands.ts'
import type {
  IterationSummary,
  IterationRow,
  IterationReport,
  IterationList,
  Backlog,
  Risk,
} from '../../packages/contracts/iterations.ts'
import {
  iterationDays,
  iterationGoalLength,
  iterationNameLength,
  iterationNoteLength,
  maxIterationScope,
  maxOpenIterations,
  iterationPageSize,
} from '../../packages/contracts/iteration-limits.ts'
import './iteration-view.css'

type Visit = (page: 'iterations' | 'work', id?: string, tab?: Tab) => void
type Props = {
  Form: typeof Form
  useBacklog: (q: string, offset: number) => { data?: Backlog; error: unknown; reload: () => void }
  commit: (c: IterationCommand, key: string) => Promise<Applied>
  visit: Visit
  editable: boolean
  stale: boolean
  reload: () => void
}

type Dialog = Pick<Props, 'Form' | 'commit' | 'visit' | 'stale'> & { close: () => void }
type EditIntent =
  | { type: 'edit' | 'add' | 'close'; report: IterationReport }
  | { type: 'move'; report: IterationReport; row: IterationRow }
const reference = ({ id, version }: { id: string; version: number }) => ({ id, version })
const riskNames: Record<Risk, string> = {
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
function Pages({
  data,
  jump,
}: {
  data: Pick<Backlog, 'offset' | 'total'>
  jump: (offset: number) => void
}) {
  if (data.total <= iterationPageSize && !data.offset) return null
  return (
    <div className="it-pages">
      <button
        type="button"
        className="outline small"
        disabled={!data.offset}
        aria-label="上一页"
        onClick={() => jump(data.offset - iterationPageSize)}
      >
        <ChevronLeft size={14} />
      </button>
      <span>
        {data.total ? Math.min(data.total, data.offset + 1) : 0}–
        {Math.min(data.total, data.offset + iterationPageSize)} / {data.total}
      </span>
      <button
        type="button"
        className="outline small"
        disabled={data.offset + iterationPageSize >= data.total}
        aria-label="下一页"
        onClick={() => jump(data.offset + iterationPageSize)}
      >
        <ChevronRight size={14} />
      </button>
    </div>
  )
}
function Editor({
  row,
  today,
  Form,
  commit,
  visit,
  close,
  stale,
}: Dialog & { row?: IterationSummary; today: string }) {
  const [start, changeStart] = useState(row?.start ?? today)
  const [end, changeEnd] = useState(row?.end ?? '')
  const reversed = !!start && !!end && end < start
  return (
    <Form
      title={row ? '调整迭代' : '新建迭代'}
      close={close}
      submit={row ? '保存调整' : '创建迭代'}
      success={row ? '排期已更新' : '迭代已创建'}
      disabled={stale || reversed}
      send={async (data, _, key) => {
        const value = {
          name: String(data.get('name')).trim(),
          goal: String(data.get('goal')).trim(),
          start,
          end,
        }
        if (!value.name || !value.goal) throw Error('请填写迭代名称和交付目标')
        const result = await commit(
          row
            ? { type: 'iteration.update', ...reference(row), value }
            : { type: 'iteration.create', value },
          key,
        )
        if (!row) visit('iterations', result.id)
      }}
    >
      <label>
        迭代名称
        <input
          required
          name="name"
          defaultValue={row?.name}
          maxLength={iterationNameLength}
          placeholder="如 订单体验 · 第 12 期"
        />
      </label>
      <label>
        交付目标
        <textarea
          required
          name="goal"
          defaultValue={row?.goal}
          maxLength={iterationGoalLength}
          rows={3}
          placeholder="本次迭代希望完成什么？"
        />
      </label>
      <div className="it-dates">
        <label>
          开始日期
          <input
            name="start"
            required
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={start}
            onChange={(e) => changeStart(e.target.value)}
          />
        </label>
        <label>
          结束日期
          <input
            name="end"
            required
            type="date"
            min={start || '0001-01-01'}
            max="9999-12-31"
            value={end}
            onChange={(e) => changeEnd(e.target.value)}
          />
        </label>
      </div>
      {reversed ? (
        <p role="alert" className="it-danger">
          结束日期不能早于开始日期
        </p>
      ) : (
        <p className="it-muted">
          按 UTC 日期计算，含首尾两天。
          {start && start === end
            ? '当天作为里程碑。'
            : end && end < today
              ? '这段排期已经结束。'
              : '到期后由团队确认结项。'}
        </p>
      )}
      {stale && (
        <p role="alert" className="it-danger">
          数据已过期，请关闭并刷新后重试。
        </p>
      )}
    </Form>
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

type Choice = Backlog['items'][number]
function AddToIteration({
  Form,
  commit,
  close,
  stale,
  report,
  useBacklog,
}: Dialog & Pick<Props, 'useBacklog'> & { report: IterationReport }) {
  const { plan } = report
  const [selected, choose] = useState<Choice[]>([])
  const [input, search] = useState('')
  const [offset, jump] = useState(0)
  const [q, setQuery] = useState('')
  const [summary, show] = useState(false)
  const available = maxIterationScope - plan.total
  useEffect(() => {
    const timeout = setTimeout(() => setQuery(input.trim()), 180)
    return () => clearTimeout(timeout)
  }, [input])
  const { data, error, reload } = useBacklog(q, offset)
  const waiting = input.trim() !== q || !data
  const rows = summary ? selected : waiting ? [] : data.items
  const ids = new Set(selected.map((row) => row.id))
  return (
    <Form
      title="排入需求"
      close={close}
      submit={'确认排入 (' + selected.length + ')'}
      wide
      disabled={stale || selected.length === 0 || !!error || waiting}
      success="已调整迭代范围"
      send={async (_, __, key) => {
        await commit(
          { type: 'iteration.add', ...reference(plan), items: selected.map(reference) },
          key,
        )
      }}
    >
      <div className="it-picker">
        <strong>{plan.name}</strong>
        <div className="it-muted">
          显示尚未排期的未交付需求 · 还可选 {available - selected.length} 项
        </div>
        <div className="it-picker-actions">
          <input
            type="search"
            placeholder="搜索标题或编号"
            aria-label="搜索待排期需求"
            maxLength={180}
            value={input}
            disabled={summary}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
            onChange={(e) => {
              search(e.target.value)
              jump(0)
            }}
          />
          <button
            type="button"
            className="outline small"
            aria-pressed={summary}
            disabled={!summary && !selected.length}
            onClick={() => show(!summary)}
          >
            {summary ? '全部候选' : '查看已选'}
          </button>
        </div>
        <input name="scope" type="hidden" value={JSON.stringify(selected.map(reference))} />
        {(stale || !!error) && (
          <div role="alert" className="it-error">
            候选数据过期，暂停提交。
            {!stale && (
              <button type="button" className="link" onClick={reload}>
                重试
              </button>
            )}
          </div>
        )}
        {rows.map((row) => (
          <label key={row.id} className="it-candidate">
            <input
              type="checkbox"
              checked={ids.has(row.id)}
              disabled={!ids.has(row.id) && selected.length >= available}
              onChange={(e) =>
                choose(
                  e.target.checked ? [...selected, row] : selected.filter((r) => r.id !== row.id),
                )
              }
            />
            <span>
              <strong>{row.title}</strong>
              <span className="it-candidate-meta">
                <code>{row.id}</code> · P{row.priority} · {row.ownerName} · {stagesText[row.stage]}
                {row.due ? ' · ' + row.due : ''}
              </span>
            </span>
          </label>
        ))}
        {!rows.length && !error && (
          <div className="it-no-rows" role="status">
            {summary
              ? '当前没有已选需求'
              : waiting
                ? '正在读取…'
                : q
                  ? '没有匹配的待排期需求'
                  : '暂无待排期需求'}
          </div>
        )}
        {data && !summary && <Pages data={data} jump={jump} />}
      </div>
    </Form>
  )
}

function ResolveScope({
  Form,
  commit,
  close,
  stale,
  report,
  row,
}: Dialog & { report: IterationReport; row?: IterationRow }) {
  const { plan, today, targets } = report
  const moving = row ? [row] : report.rows.filter((r) => r.stage !== 'done')
  const [to, select] = useState('')
  const target = targets.find((item) => item.id === to)
  const eligible = targets.filter((t) => t.end >= today && (row || t.end > plan.end))
  const room = eligible.some((t) => t.total + moving.length <= maxIterationScope)
  const [reason, explain] = useState('')
  return (
    <Form
      title={row ? '调整需求排期' : '确认结项'}
      close={close}
      submit={row ? '确认调整' : '确认结项'}
      success={row ? '已调整需求排期' : '已结项，记录已保存'}
      disabled={stale || (!to && !!moving.length) || !reason.trim()}
      send={async (_, __, key) => {
        const destination = target ? reference(target) : 'backlog'
        const fields = { ...reference(plan), reason: reason.trim() }
        await commit(
          row
            ? { ...fields, type: 'iteration.move', item: reference(row), destination }
            : {
                ...fields,
                type: 'iteration.close',
                snapshot: report.snapshot!,
                destination: moving.length ? destination : undefined,
              },
          key,
        )
      }}
    >
      <div className="it-decision">
        {row ? (
          <>
            <strong>
              {row.id} · {row.title}
            </strong>
            <p>当前迭代为「{plan.name}」。调整排期保留需求、任务和评审记录。</p>
          </>
        ) : (
          <>
            <strong>{plan.name}</strong>
            <p>
              共 {plan.total} 项，已交付 {plan.delivered} 项，未完成 {moving.length}{' '}
              项。结项将永久保留当前范围和进度，无法重新打开。
            </p>
            {plan.end > today && (
              <p className="it-warning">计划在 {plan.end} 结束，本次将提前结项。</p>
            )}
            {moving.length > 0 && (
              <details>
                <summary>核对未完成需求（{moving.length}）</summary>
                {moving.map((m) => (
                  <div key={m.id}>
                    <code>{m.id}</code> {m.title}
                  </div>
                ))}
              </details>
            )}
          </>
        )}
        {moving.length > 0 && (
          <>
            <label>
              {row ? '调整至' : '未完成需求去向'}
              <select
                required
                name="destination"
                value={to}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">请选择去向</option>
                <option value="backlog">退回待排期</option>
                {eligible.map((t) => (
                  <option
                    key={t.id}
                    value={t.id}
                    disabled={t.total + moving.length > maxIterationScope}
                  >
                    {t.name} · {t.end} 截止 · 余 {maxIterationScope - t.total} 项
                  </option>
                ))}
              </select>
            </label>
            {target ? (
              <div className="it-muted">
                「{target.name}」将由 {target.total} 项变为 {target.total + moving.length} 项。
              </div>
            ) : to === 'backlog' ? (
              <div className="it-muted">
                <Unlink size={13} aria-hidden /> {moving.length}{' '}
                项将回到待排期列表，需求本身不会删除。
              </div>
            ) : !room ? (
              <div className="it-muted">
                {row ? '暂无可转入的迭代。' : '暂无剩余空间足够且结束日期更晚的迭代。'}
              </div>
            ) : null}
          </>
        )}
        <label>
          {row ? '调整原因' : '结项说明'}
          <textarea
            required
            name="reason"
            rows={3}
            value={reason}
            onChange={(e) => explain(e.target.value)}
            maxLength={iterationNoteLength}
          />
        </label>
        {stale && (
          <p role="alert" className="it-danger">
            数据已变更，请先关闭并刷新后核对。
          </p>
        )}
      </div>
    </Form>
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
                  {riskNames[r]}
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
export function IterationDetail({ report, ...props }: Props & { report: IterationReport }) {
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
      {intent?.type === 'edit' && (
        <Editor {...dialog} row={intent.report.plan} today={intent.report.today} />
      )}
      {intent?.type === 'add' && <AddToIteration {...dialog} report={intent.report} />}
      {(intent?.type === 'move' || intent?.type === 'close') && (
        <ResolveScope
          {...dialog}
          report={intent.report}
          row={intent.type === 'move' ? intent.row : undefined}
        />
      )}
    </section>
  )
}
