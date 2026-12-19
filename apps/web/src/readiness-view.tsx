import { useState } from 'react'
import {
  ArrowUpRight,
  CircleCheck,
  CircleDashed,
  CirclePause,
  Download,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  ListChecks,
} from 'lucide-react'
import {
  readinessStates,
  type CheckState,
  type ReadinessReport,
} from '../../../packages/contracts/readiness.ts'
import { details, groups, labels, type Destination } from './readiness-copy.ts'
import { downloadJson } from './download.ts'
import './readiness.css'
const symbols = {
  blocked: TriangleAlert,
  pending: CirclePause,
  verified: CircleCheck,
  unused: CircleDashed,
}
const states = ['all', ...readinessStates] as const
type Filter = (typeof states)[number]
const needs = (status: CheckState) => status === 'blocked' || status === 'pending'
export function Readiness({
  data,
  loading,
  failed,
  reload,
  visit,
}: {
  data?: ReadinessReport
  loading: boolean
  failed: boolean
  reload: () => void
  visit: (page: Destination, focus?: string) => void
}) {
  const [filter, pick] = useState<Filter>('all')
  const [saved, notify] = useState<'error' | 'started'>()
  const stale = loading || failed
  const count = (filter: Filter) =>
    data?.checks.filter((row) => row.status === filter || filter === 'all').length ?? 0
  function download() {
    if (!data || stale) return
    try {
      downloadJson(
        new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n'),
        data.project + '-readiness-' + data.captured.slice(0, 10) + '.json',
      )
      notify('started')
    } catch {
      notify('error')
    }
  }
  const visible = (data?.checks ?? [])
    .filter((row) => filter === 'all' || row.status === filter)
    .map((row) => ({ ...row, ...details(row) }))
  return (
    <section className="readiness" aria-label="交付自检结果">
      <div className="readiness-head">
        <div className="readiness-ref">
          {data && (
            <>
              <strong>{data.project}</strong>
              {data.demo && <span>演示样例</span>}
              <time dateTime={data.captured}>
                {new Date(data.captured).toLocaleString('zh-CN', { hour12: false })}
              </time>
            </>
          )}
        </div>
        <div className="readiness-actions">
          <button
            className="outline small"
            onClick={() => {
              notify(undefined)
              reload()
            }}
            disabled={loading}
          >
            <RefreshCw size={14} />
            {loading ? '核对中…' : failed ? '重新核对' : '刷新自检'}
          </button>
          <button className="outline small" onClick={download} disabled={stale || !data}>
            <Download size={14} />
            下载报告
          </button>
        </div>
      </div>
      {stale && (
        <div role={failed ? 'alert' : 'status'} className="readiness-note">
          {failed ? '自检未完成，请核对网络和项目权限。' : '正在核对配置与近期记录…'}
          {data && ' 当前显示上次结果，暂不能下载。'}
        </div>
      )}
      {!stale && saved && (
        <div role={saved === 'started' ? 'status' : 'alert'} className="readiness-note">
          {saved === 'error'
            ? '无法下载，请检查浏览器权限后重试。'
            : '已请求下载全部自检结果。报告仅供内部核对。'}
        </div>
      )}
      {data && (
        <>
          <div role="group" aria-label="筛选自检状态" className="readiness-filter">
            {states.map((state) => {
              const Icon = state === 'all' ? ListChecks : symbols[state]
              const name = state === 'all' ? '全部' : labels[state]
              return (
                <button
                  key={state}
                  data-level={state}
                  aria-label={name + ' ' + count(state)}
                  aria-pressed={filter === state}
                  onClick={() => pick(state)}
                >
                  <Icon size={16} />
                  <span>{name}</span>
                  <strong>{count(state)}</strong>
                </button>
              )
            })}
          </div>
          {groups.map((group, index) => {
            const rows = visible.filter((row) => row.group === index)
            if (!rows.length) return null
            return (
              <section className="readiness-group" key={group}>
                <h2>
                  {group} <small>{rows.length}</small>
                </h2>
                {rows.map((row) => {
                  const Icon = symbols[row.status]
                  return (
                    <div key={row.id} className="readiness-row" data-level={row.status}>
                      <span className="readiness-status">
                        <Icon size={14} />
                        {labels[row.status]}
                      </span>
                      <h3>{row.title}</h3>
                      <div className="readiness-fact">
                        {row.fact}
                        {(row.status === 'unused' ||
                          needs(row.status) ||
                          row.id === 'production' ||
                          row.id === 'identity') && <p>{row.next}</p>}
                      </div>
                      <button
                        className="link"
                        aria-label={row.title + ' · ' + row.action}
                        onClick={() => visit(row.destination, row.focus)}
                      >
                        {row.action}
                        <ArrowUpRight size={14} />
                      </button>
                    </div>
                  )
                })}
              </section>
            )
          })}
          {!visible.length && (
            <div className="readiness-clear" role="status">
              没有符合条件的检查项。
              <button className="link" onClick={() => pick('all')}>
                查看全部
              </button>
            </div>
          )}
          <footer>
            <ShieldCheck size={17} />
            <span>
              还需企业独立核对授权、业务验收、备份恢复和回滚演练。自检不批准发布，也不访问外部系统。
            </span>
          </footer>
        </>
      )}
    </section>
  )
}
