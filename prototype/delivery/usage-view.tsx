import { useState } from 'react'
import { ArrowLeft, ArrowRight, Download, RefreshCw } from 'lucide-react'
import { engines, roles } from '../../packages/contracts/model.ts'
import {
  usageDates,
  usageWindows,
  type UsageWindow,
  type UsageReport,
  type UsageRow,
} from '../../packages/contracts/usage.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
import { engineText, roleText } from '../../apps/web/src/labels.ts'
import './usage.css'
const n = (value: number) => value.toLocaleString('zh-CN')
function counts(rows: UsageRow[]) {
  let started = 0,
    reported = 0,
    input = 0,
    output = 0
  for (const r of rows) {
    started += r.started
    reported += r.reported
    input += r.input ?? 0
    output += r.output ?? 0
  }
  return { started, reported, input, output }
}
function Line({
  label,
  rows,
  summary = false,
}: {
  label: string
  rows: UsageRow[]
  summary?: boolean
}) {
  const { started, reported, input, output } = counts(rows)
  if (!started && !summary) return null
  const values = [
    n(started),
    n(reported),
    n(started - reported),
    reported ? n(input) : '—',
    reported ? n(output) : '—',
  ]
  return (
    <div className={'usage-line' + (summary ? ' usage-total' : '')}>
      <strong>{label}</strong>
      {['启动', '上报', '缺报', '输入', '输出'].map((name, i) => (
        <span key={name} className={i === 2 && started > reported ? 'usage-gap' : ''}>
          <small>{name}</small>
          {values[i]}
        </span>
      ))}
    </div>
  )
}
function UsageDetails({ data }: { data: UsageReport }) {
  const [selected, pick] = useState<string>()
  const dates = usageDates(data.captured, data.days)
  const index = selected ? dates.indexOf(selected) : -1
  const hits = new Map<string, number>()
  for (const row of data.rows) hits.set(row.day, (hits.get(row.day) ?? 0) + row.started)
  const max = Math.max(1, ...hits.values())
  const list = index < 0 ? data.rows : data.rows.filter((row) => row.day === selected)
  const { started, reported } = counts(list)
  if (!data.rows.length)
    return (
      <p className="usage-message">近 {data.days} 天还没有启动记录。排队中的角色会先预留额度。</p>
    )
  return (
    <>
      <div className="usage-figure">
        <div className="usage-ribbon">
          <strong>每日启动次数</strong>
          <span>峰值 {n(max)} 次</span>
        </div>
        <div className="usage-chart">
          <div className="usage-bars" aria-hidden>
            {dates.map((d, i) => (
              <div key={d} data-active={index === i} data-muted={index >= 0 && index !== i}>
                <i style={{ height: ((hits.get(d) ?? 0) / max) * 100 + '%' }} />
              </div>
            ))}
          </div>
          <input
            type="range"
            aria-label="选择统计日期"
            aria-valuetext={
              index < 0
                ? '全部日期'
                : dates[index] + '，启动 ' + n(hits.get(dates[index]) ?? 0) + ' 次'
            }
            min={0}
            max={data.days - 1}
            value={index < 0 ? data.days - 1 : index}
            onChange={(e) => pick(dates[Number(e.target.value)])}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const i =
                e.detail === 0
                  ? Number(e.currentTarget.value)
                  : Math.floor(((e.clientX - box.left) * dates.length) / box.width)
              pick(dates[Math.min(dates.length - 1, Math.max(0, i))])
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') pick(undefined)
              if (index < 0 && ['End', 'ArrowRight', 'Enter'].includes(e.key)) pick(dates.at(-1))
            }}
          />
        </div>
        <div className="usage-axis">
          <span>{dates[0].slice(5)}</span>
          <span>点选或用方向键查看单日</span>
          <span>{dates.at(-1)!.slice(5)}</span>
        </div>
      </div>
      <div className="usage-ribbon">
        <div className="usage-date">
          <button
            className="icon"
            aria-label="上一天"
            disabled={index === 0}
            onClick={() => pick(dates[index < 0 ? data.days - 1 : index - 1])}
          >
            <ArrowLeft size={15} />
          </button>
          <strong>{index < 0 ? '近 ' + data.days + ' 天' : dates[index]}</strong>
          <button
            className="icon"
            aria-label="下一天"
            disabled={index === data.days - 1}
            onClick={() => pick(dates[index + 1])}
          >
            <ArrowRight size={15} />
          </button>
          {index >= 0 && (
            <button className="link" onClick={() => pick(undefined)}>
              全部日期
            </button>
          )}
        </div>
        <span role="status">
          启动 {n(started)} 次 · 已上报 {n(reported)} 次 · 缺报 {n(started - reported)} 次
        </span>
      </div>
      {started ? (
        <>
          <div className="usage-line usage-cols" aria-hidden>
            <b>引擎 / 角色</b>
            <span>启动</span>
            <span>上报</span>
            <span>缺报</span>
            <span>输入 Token</span>
            <span>输出 Token</span>
          </div>
          {engines.map((engine) => {
            const matches = list.filter((row) => row.engine === engine)
            return (
              <section key={engine} aria-label={engineText[engine] + ' 用量'}>
                <Line summary label={engineText[engine]} rows={matches} />
                {roles.map((role) => (
                  <Line
                    key={role}
                    label={roleText[role]}
                    rows={matches.filter((row) => row.role === role)}
                  />
                ))}
              </section>
            )
          })}
        </>
      ) : (
        <p className="usage-message">所选日期没有角色启动。</p>
      )}
    </>
  )
}
export function Usage({
  data,
  days,
  change,
  loading,
  failed,
  reload,
}: {
  data?: UsageReport
  days: UsageWindow
  change: (n: UsageWindow) => void
  loading: boolean
  failed: boolean
  reload: () => void
}) {
  const [notice, say] = useState('')
  const current = data?.days === days ? data : undefined
  const stale = loading || failed || !current
  function download() {
    if (stale) return
    try {
      downloadJson(
        new TextEncoder().encode(JSON.stringify(current, null, 2) + '\n'),
        current.project + '-usage-' + days + 'd-' + current.captured.slice(0, 10) + '.json',
      )
      say('已请求下载近 ' + days + ' 天的完整统计。')
    } catch {
      say('导出失败，请重试。')
    }
  }
  return (
    <section className="usage-report" aria-label="AI 用量报告">
      <div className="usage-ribbon">
        <div className="usage-tabs" role="group" aria-label="统计区间">
          {usageWindows.map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => {
                say('')
                change(n)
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
              say('')
              reload()
            }}
          >
            <RefreshCw size={14} />
            刷新
          </button>
          <button className="outline small" disabled={stale} onClick={download}>
            <Download size={14} />
            导出近 {days} 天
          </button>
        </div>
      </div>
      {current && (
        <div className="usage-meta">
          {current.demo ? '演示样例 · ' : ''}
          {current.project} · {current.captured.slice(0, 16).replace('T', ' ')} UTC
        </div>
      )}
      {loading && (
        <p className="usage-message" role="status">
          正在更新用量报告…
        </p>
      )}
      {failed && (
        <p className="usage-message" role="alert">
          无法更新用量报告。{current ? '已保留上次结果，暂停下载。' : ''}请刷新重试。
        </p>
      )}
      {notice && !stale && <span role="status">{notice}</span>}
      {current && <UsageDetails key={current.project + days} data={current} />}
      <p className="usage-message">
        每个角色按领取时间计一次，日期按 UTC 划分。输入和输出仅汇总对应 SDK 已上报的
        Token，缺报用「—」表示。执行中、失败和部分历史记录可能缺报。统计不含业务机器人，费用以供应商账单为准。
      </p>
    </section>
  )
}
