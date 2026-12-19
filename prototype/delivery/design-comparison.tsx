import { useId, useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, GitCompareArrows } from 'lucide-react'
import type {
  Difference,
  DifferenceSet,
  RevisionOption,
  Section,
  Fragment,
} from '../../apps/web/src/compare-types.ts'
import './design-comparison.css'

type Input = {
  current: RevisionOption
  earlier: RevisionOption[]
  compare: (revision: number) => DifferenceSet
  visit: (revision: number) => void
}
type Filter = 'all' | Section
const areas = { all: '全部', text: '方案说明', screens: '原型与验证', plan: '任务计划' } as const
const states = { changed: '修改', added: '新增', removed: '移除', same: '未变' }
function Segment({ value }: { value?: Fragment }) {
  if (!value) return <span className="dc-missing">无此项</span>
  const [head, changed, tail] = value
  if (!head && !changed && !tail) return <span className="dc-missing">空值</span>
  return (
    <>
      {head}
      {changed && <mark>{changed}</mark>}
      {tail}
    </>
  )
}
function Line({ row, left, right }: { row: Difference; left: number; right: number }) {
  return (
    <article className="dc-line" data-kind={row.state}>
      <div className="dc-label">
        <span>{states[row.state]}</span>
        <strong>{row.label}</strong>
      </div>
      <div className="dc-values">
        {(['before', 'after'] as const).map((side) => (
          <div key={side} className={'dc-value ' + side}>
            <div className="dc-version">
              {side === 'before' ? '基准 v' + left : '查看中 v' + right}
            </div>
            {row.fields.map((field, i) => (
              <div key={i} className="dc-field">
                {field.label && <b>{field.label}</b>}
                <div>
                  <Segment value={field[side]} />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </article>
  )
}
function RevisionMeta({ item }: { item: RevisionOption }) {
  return (
    <span className="dc-meta">
      <strong>v{item.revision}</strong> · {item.submitted ? '已送审' : '草稿'} · {item.author} ·{' '}
      {item.at}
    </span>
  )
}
export function DesignComparison({ current, earlier, compare, visit }: Input) {
  const id = useId()
  const [expanded, toggle] = useState(false)
  const [selected, choose] = useState<number>()
  const [group, pick] = useState<Filter>('all')
  const [same, show] = useState(false)
  const base =
    earlier.find((x) => x.revision === selected) ?? earlier.find((x) => x.submitted) ?? earlier[0]
  const value = useMemo(
    () => (expanded && base ? compare(base.revision) : undefined),
    [compare, expanded, base?.revision],
  )
  if (!base) return null
  const rows = value?.rows ?? []
  const changes = rows.filter((r) => r.state !== 'same')
  const items = same ? rows : changes
  const visible = (filter: Filter) =>
    filter === 'all' ? items : items.filter((r) => r.group === filter)
  const scope = visible(group)
  return (
    <section className="dc" aria-label="方案版本对比">
      <button
        type="button"
        className="dc-trigger"
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        <GitCompareArrows size={16} />
        <strong>对比方案</strong>
        <span>
          v{base.revision} <ArrowRight size={13} /> v{current.revision}
        </span>
        <ChevronDown size={15} className="dc-arrow" />
      </button>
      <div id={id} hidden={!expanded}>
        {value && (
          <div className="dc-body">
            <div className="dc-picker">
              <label>
                对比基准版本
                <select
                  aria-label="对比基准版本"
                  value={base.revision}
                  onChange={(e) => {
                    choose(Number(e.target.value))
                    pick('all')
                    show(false)
                  }}
                >
                  {earlier.map((x) => (
                    <option value={x.revision} key={x.revision}>
                      v{x.revision} · {x.submitted ? '已送审' : '草稿'}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="link" onClick={() => visit(base.revision)}>
                查看基准全文
                <ArrowUpRight size={14} />
              </button>
            </div>
            <div className="dc-summary">
              <RevisionMeta item={base} />
              <ArrowRight size={13} />
              <RevisionMeta item={current} />
            </div>
            {base.returned && (
              <div className="dc-return">
                <strong>v{base.revision} 退回意见</strong>
                <span>{base.returned}</span>
              </div>
            )}
            {!value.plan && (
              <p className="dc-scope">
                只有两版都已送审时才能对比任务计划。草稿未冻结任务，本次不比较任务。
              </p>
            )}
            <div className="dc-controls">
              <div role="group" aria-label="按内容查看">
                {(['all', 'text', 'screens', 'plan'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={k === 'plan' && !value.plan}
                    aria-pressed={k === group}
                    onClick={() => pick(k)}
                  >
                    {areas[k]} <span>{k === 'plan' && !value.plan ? '—' : visible(k).length}</span>
                  </button>
                ))}
              </div>
              <label>
                <input type="checkbox" checked={same} onChange={(e) => show(e.target.checked)} />
                包含未变项
              </label>
            </div>
            <div role="status" className="dc-count">
              共 {changes.length} 项变化 · 当前显示 {scope.length} 项
            </div>
            {group === 'screens' && (
              <p className="dc-help">原型按页面顺序对照。插入或移动页面也会产生差异。</p>
            )}
            {group === 'plan' && value.plan && (
              <p className="dc-help">仅核对送审时冻结的分工与关联，不包含任务进度和完成凭据。</p>
            )}
            {!scope.length && (
              <p className="dc-empty">
                {same
                  ? '此范围没有可对比的内容。'
                  : group === 'all'
                    ? '两版可对比的内容一致。'
                    : '此范围没有变化。'}
              </p>
            )}
            <div className="dc-lines">
              {scope.map((row) => (
                <Line key={row.key} row={row} left={base.revision} right={current.revision} />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
