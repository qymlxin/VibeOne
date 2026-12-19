import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { usageWindows } from '../../packages/contracts/usage.ts'
import {
  measurements,
  pageSize,
  type FlowQueue,
  type FlowReport,
  type FlowRow,
  type FlowScope,
  type FlowSelection,
  type FlowStage,
} from '../../packages/contracts/flow.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
import { stagesText } from '../../apps/web/src/labels.ts'
import '../../apps/web/src/usage.css'
import './flow-view.css'

const captions: Record<FlowScope, string> = {
  delivery: '需求交付周期',
  deploy: '生产部署',
  rollback: '生产回滚',
  recovery: '事件恢复耗时',
  backlog: '当前积压',
  blocked: '关联未解决事件',
  overdue: '已逾期',
  active: '未解决事件',
}
const outcomes: Record<FlowRow['state'], string> = {
  ...stagesText,
  open: '待响应',
  acknowledged: '已认领',
  delivered: '已交付',
  resolved: '已解决',
  missing: '时长缺失',
  succeeded: '成功',
  failed: '失败',
  unconfirmed: '未确认',
}
const clock = (at: string) => at.slice(0, 19).replace('T', ' ')
function duration(ms: number | null) {
  if (ms === null) return '—'
  if (ms < 1000) return ms + ' 毫秒'
  const [factor, unit] =
    ms >= 86_400_000
      ? ([86_400_000, '天'] as const)
      : ms >= 3_600_000
        ? ([3_600_000, '小时'] as const)
        : ms >= 60_000
          ? ([60_000, '分钟'] as const)
          : ([1000, '秒'] as const)
  return Number((ms / factor).toFixed(1)) + ' ' + unit
}

function figures(data: FlowReport, key: (typeof measurements)[number]) {
  const report = data[key]
  if ('medianMs' in report) {
    return [
      duration(report.medianMs),
      '中位数 · P90 ' + duration(report.p90Ms),
      (key === 'delivery' ? '交付 ' : '解决 ') + report.total + ' · 缺失 ' + report.missing,
    ]
  }
  const confirmed = report.succeeded + report.failed
  const share = confirmed ? Number(((100 * report.succeeded) / confirmed).toFixed(1)) : null
  const rate =
    share === null
      ? '—'
      : share === 100 && report.failed
        ? '<100%'
        : share === 0 && report.succeeded
          ? '<0.1%'
          : share + '%'
  return [
    rate,
    '成功 ' + report.succeeded + ' · 失败 ' + report.failed,
    '未确认 ' + report.unconfirmed,
  ]
}

function Rules() {
  return (
    <details className="flow-rules">
      <summary>统计口径与缺失数据</summary>
      <dl>
        <dt>时间与样本</dt>
        <dd>
          按 UTC
          自然日统计，包含今天和采集时刻。依据结束时间入选，开始时间可早于区间。时长取有效样本中位数，P90
          为从小到大排列后位于 90% 处的值，位置向上取整。
        </dd>
        <dt>交付与恢复</dt>
        <dd>
          从需求建单到最终结案，含非生产项目。从工作台记录事件上报或告警触发到解决。端点缺失、重复或倒置均不计时长。只有恢复通知的事件计入解决数。
        </dd>
        <dt>生产回执</dt>
        <dd>
          按生产环境每次尝试的回执统计。成功占比只计算已确认的成功与失败。未确认按下发申请时间单列。部署成功后仍可能回滚。
        </dd>
        <dt>当前积压</dt>
        <dd>
          包括全部未交付需求。截止日早于 UTC
          今天为逾期。直接关联未解决事件的需求是阻塞线索，按需求去重，可能同时逾期。未解决事件包含未关联需求的事件。
        </dd>
      </dl>
    </details>
  )
}

type Review = (scope: FlowScope, stage?: FlowStage, offset?: number) => void
function Matrix({
  data,
  review,
  disabled,
}: {
  data: FlowReport
  review: Review
  disabled: boolean
}) {
  const overall: FlowQueue = { backlog: 0, overdue: 0, blocked: 0 }
  let largest = 1
  for (const row of data.stages) {
    overall.backlog += row.backlog
    overall.overdue += row.overdue
    overall.blocked += row.blocked
    largest = Math.max(largest, row.backlog)
  }
  const count = (row: FlowQueue, scope: keyof FlowQueue, stage?: FlowStage) => {
    const selected = data.page.scope === scope && data.page.stage === stage
    const name = stage ? stagesText[stage] : '全部阶段'
    return (
      <button
        className={'flow-number ' + scope}
        aria-label={
          scope === 'backlog'
            ? name + ' ' + row[scope] + ' · 当前积压'
            : name + ' · ' + captions[scope] + ' ' + row[scope]
        }
        aria-pressed={selected}
        disabled={disabled || !row[scope]}
        onClick={() => review(scope, stage)}
      >
        {scope === 'backlog' && (
          <>
            <span>{name}</span>
            <span className="flow-track" aria-hidden>
              {stage && <i style={{ width: (row.backlog / largest) * 100 + '%' }} />}
            </span>
          </>
        )}
        <b>{row[scope]}</b>
      </button>
    )
  }
  return (
    <section className="flow-current" aria-label="当前积压">
      <div className="usage-ribbon">
        <h2>
          当前积压 <strong>{overall.backlog}</strong>
        </h2>
        <button
          className="link"
          aria-pressed={data.page.scope === 'active'}
          disabled={disabled || !data.active}
          onClick={() => review('active')}
        >
          未解决事件 {data.active}
          <ChevronRight size={13} />
        </button>
      </div>
      <p>全部未交付需求，与所选天数无关。关联事件仅计仍有未解决事件的需求。</p>
      <div className="flow-stage flow-colnames" aria-hidden>
        <span>
          所处阶段 <b>需求数</b>
        </span>
        <span>逾期</span>
        <span>关联事件</span>
      </div>
      {data.stages.map((row) => (
        <div className="flow-stage" key={row.stage}>
          {count(row, 'backlog', row.stage)}
          {count(row, 'overdue', row.stage)}
          {count(row, 'blocked', row.stage)}
        </div>
      ))}
      <div className="flow-stage flow-overall">
        {count(overall, 'backlog')}
        {count(overall, 'overdue')}
        {count(overall, 'blocked')}
      </div>
    </section>
  )
}

type Visit = (target: 'work' | 'incidents', id: string, delivery: boolean) => void
function Line({
  row,
  scope,
  visit,
  disabled,
}: {
  row: FlowRow
  scope: FlowScope
  visit: Visit
  disabled: boolean
}) {
  const incident = scope === 'active' || scope === 'recovery'
  const receipt = scope === 'deploy' || scope === 'rollback'
  const state = [outcomes[row.state], row.overdue ? '逾期' : '', row.blocked ? '关联事件' : '']
    .filter(Boolean)
    .join(' · ')
  const timing =
    scope === 'active'
      ? '上报'
      : scope === 'delivery'
        ? '结案'
        : scope === 'recovery'
          ? '解决'
          : receipt
            ? row.state === 'unconfirmed'
              ? '申请'
              : '回执'
            : '更新'
  return (
    <li>
      <button
        className="flow-link"
        disabled={disabled}
        onClick={() => visit(incident ? 'incidents' : 'work', row.id, receipt || !!row.blocked)}
      >
        <span>
          <strong>
            {row.id} <ArrowUpRight size={13} />
          </strong>
          {row.attempt && <small>尝试 {row.attempt}</small>}
        </span>
        <span>
          {row.start && <small>开始 {clock(row.start)}</small>}
          <small>
            {timing} {clock(row.at)}
          </small>
        </span>
        <span
          className={
            ['missing', 'unconfirmed', 'failed'].includes(row.state) ? 'flow-gap' : undefined
          }
        >
          {row.elapsedMs !== undefined ? (
            <>
              <strong>{duration(row.elapsedMs)}</strong>
              <small>{state}</small>
            </>
          ) : (
            state
          )}
        </span>
      </button>
    </li>
  )
}

export function ProjectFlow({
  data,
  selection,
  change,
  loading,
  failed,
  reload,
  visit,
}: {
  data?: FlowReport
  selection: FlowSelection
  change: (q: FlowSelection) => void
  loading: boolean
  failed: boolean
  reload: () => void
  visit: Visit
}) {
  const [notice, say] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const pendingFocus = useRef(false)
  const { days, scope, stage, offset } = selection
  const current =
    data?.days === days &&
    data.page.scope === scope &&
    data.page.stage === stage &&
    data.page.offset === offset
      ? data
      : undefined
  const stale = loading || failed || !current
  const page = current?.page
  useEffect(() => {
    if (!stale && pendingFocus.current && heading.current) {
      pendingFocus.current = false
      heading.current.focus({ preventScroll: true })
      heading.current.scrollIntoView({ block: 'start' })
    }
  }, [stale, current])
  const review: Review = (scope, stage, offset = 0) => {
    if (!current || stale) return
    say('')
    if (
      current.page.scope === scope &&
      current.page.stage === stage &&
      current.page.offset === offset
    ) {
      heading.current?.focus()
      heading.current?.scrollIntoView({ block: 'start' })
      return
    }
    pendingFocus.current = true
    change({ days, scope, stage, offset, revision: current.revision })
  }
  function save() {
    if (!current || stale) return
    try {
      downloadJson(
        new TextEncoder().encode(JSON.stringify(current, null, 2) + '\n'),
        [
          current.project,
          'flow',
          days + 'd',
          current.captured.slice(0, 10),
          scope,
          stage ?? 'all',
          offset,
        ].join('-') + '.json',
      )
      say('已请求下载统计摘要及本页 ' + current.page.items.length + ' 条记录。')
    } catch {
      say('导出失败，请重试。')
    }
  }
  return (
    <section className="usage-report flow-report" aria-label="项目交付度量">
      <div className="usage-ribbon">
        <div className="usage-tabs" role="group" aria-label="统计区间">
          {usageWindows.map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => {
                pendingFocus.current = false
                say('')
                change({ days: n, scope: 'delivery', offset: 0 })
              }}
            >
              近 {n} 天
            </button>
          ))}
        </div>
        <div className="usage-actions">
          <button
            className="outline small"
            disabled={loading}
            onClick={() => {
              pendingFocus.current = false
              say('')
              reload()
            }}
          >
            <RefreshCw size={14} />
            刷新
          </button>
          <button className="outline small" disabled={stale} onClick={save}>
            <Download size={14} />
            导出摘要与本页
          </button>
        </div>
      </div>
      {loading && (
        <p role="status" className="usage-message">
          正在加载交付记录…
        </p>
      )}
      {failed && (
        <p role="alert" className="usage-message">
          数据已变化或暂时无法读取。请刷新后重新核对明细。
        </p>
      )}
      {notice && !stale && (
        <p role="status" className="usage-message">
          {notice}
        </p>
      )}
      {current && page && (
        <>
          <div className="usage-meta">
            {current.demo ? '演示样例 · ' : ''}
            {current.project} · UTC · <time dateTime={current.from}>{clock(current.from)}</time> 至{' '}
            <time dateTime={current.captured}>{clock(current.captured)}</time>
          </div>
          <div className="flow-tiles">
            {measurements.map((key) => {
              const [headline, caption, sub] = figures(current, key)
              const title = captions[key] + (key === 'deploy' || key === 'rollback' ? '成功率' : '')
              return (
                <button
                  key={key}
                  disabled={stale}
                  aria-label={['核对' + title, headline, caption, sub].join(' ')}
                  aria-pressed={scope === key}
                  onClick={() => review(key)}
                >
                  <span>
                    {title}
                    <ChevronRight size={14} />
                  </span>
                  <strong>{headline}</strong>
                  <small>{caption}</small>
                  <small>{sub}</small>
                </button>
              )
            })}
          </div>
          <Rules />
          <Matrix data={current} review={review} disabled={stale} />
          <section className="flow-page" aria-label="核对记录">
            <div className="usage-ribbon">
              <h2 tabIndex={-1} ref={heading}>
                {stage ? stagesText[stage] + ' · ' : ''}
                {captions[scope]} <strong>{page.total}</strong>
              </h2>
              <small>时间均为 UTC</small>
            </div>
            {page.items.length > 0 ? (
              <ul>
                {page.items.map((row) => (
                  <Line
                    disabled={stale}
                    row={row}
                    scope={scope}
                    key={row.attempt ?? row.id}
                    visit={visit}
                  />
                ))}
              </ul>
            ) : (
              <p className="usage-message">没有符合条件的记录。</p>
            )}
            {page.total > pageSize && (
              <div className="flow-pager">
                <button
                  className="outline small"
                  disabled={stale || !offset}
                  onClick={() => review(scope, stage, offset - pageSize)}
                >
                  上一页
                </button>
                <span>
                  {offset + 1}–{offset + page.items.length} / {page.total}
                </span>
                <button
                  className="outline small"
                  disabled={stale || offset + pageSize >= page.total}
                  onClick={() => review(scope, stage, offset + pageSize)}
                >
                  下一页
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  )
}
