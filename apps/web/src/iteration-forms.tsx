import { useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight, Unlink } from 'lucide-react'
import { stagesText } from './labels.ts'
import { WorkloadAtClose } from './workload-view.tsx'
import type { Props } from './iteration-view.tsx'
import type {
  Backlog,
  IterationSummary,
  IterationReport,
  IterationRow,
} from '../../../packages/contracts/iterations.ts'
import {
  iterationGoalLength,
  iterationNameLength,
  iterationNoteLength,
  iterationPageSize,
  maxIterationScope,
} from '../../../packages/contracts/iteration-limits.ts'

type Dialog = Pick<Props, 'Form' | 'commit' | 'visit' | 'stale'> & { close: () => void }
const reference = ({ id, version }: { id: string; version: number }) => ({ id, version })
export function Pages({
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
export function Editor({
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

type Choice = Backlog['items'][number]
export function AddToIteration({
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

export function ResolveScope({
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
            <WorkloadAtClose summary={report.workload} />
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
