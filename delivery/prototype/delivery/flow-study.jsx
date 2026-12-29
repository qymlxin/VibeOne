import { useState } from 'react'
import { Moon, Sun, ChartColumn } from 'lucide-react'
import { usageDates } from '../../packages/contracts/usage.ts'
import { stages } from '../../packages/contracts/model.ts'
import { ProjectFlow } from '../../apps/web/src/flow-view.tsx'
const captured = '2026-12-19T18:04:41.000Z'
const base = { scope: 'delivery', days: 30, offset: 0 }
const at = (k) => new Date(Date.parse(captured) - k * 3_600_000).toISOString()

function dataFor(query, mode) {
  const { days, scope, offset, stage } = query
  const empty = mode === 'empty'
  const queue = stages.slice(0, -1).map((stage, i) => ({
    stage,
    backlog: empty ? 0 : [6, 3, 8, 17, 5, 7, 1, 3][i],
    overdue: empty ? 0 : [1, 0, 3, 2, 1, 1, 0, 1][i],
    blocked: empty ? 0 : [0, 1, 0, 3, 1, 0, 0, 1][i],
  }))
  const missing = mode === 'missing' ? 22 : 1
  const interval = (n, mid, p90, gap) => ({
    total: empty ? 0 : n,
    missing: empty ? 0 : gap,
    medianMs: empty || n === gap ? null : mid,
    p90Ms: empty || n === gap ? null : p90,
  })
  const delivery = interval(22, 250560000, 579000000, missing)
  const recovery = interval(8, 2700000, 14580000, 1)
  const deploy = empty
    ? { succeeded: 0, failed: 0, unconfirmed: 0 }
    : { succeeded: 19, failed: 1, unconfirmed: 1 }
  const rollback = empty ? deploy : { succeeded: 2, failed: 0, unconfirmed: 0 }
  const active = empty ? 0 : 9
  const total = empty
    ? 0
    : ({ delivery: delivery.total, recovery: recovery.total, deploy: 21, rollback: 2, active }[
        scope
      ] ?? queue.filter((x) => !stage || x.stage === stage).reduce((n, x) => n + x[scope], 0))
  const rows = Array.from({ length: total }, (_, i) => {
    const id = 'SHOP-' + (734 - i)
    const incident = '004b0313-8918-4908-97a8-' + String(741261865931 - i)
    const clock = at(i * 4 + 1)
    if (scope === 'active')
      return { id: incident, at: clock, state: i % 2 ? 'acknowledged' : 'open' }
    if (scope === 'deploy' || scope === 'rollback') {
      return {
        id,
        at: clock,
        attempt: incident,
        state: scope === 'rollback' || i >= 2 ? 'succeeded' : i ? 'unconfirmed' : 'failed',
      }
    }
    if (scope === 'recovery' || scope === 'delivery') {
      const lost = i < (scope === 'delivery' ? missing : 1)
      const elapsedMs = scope === 'delivery' ? (i + 5) * 21600000 : (i + 1) * 900000
      return {
        id: scope === 'delivery' ? id : incident,
        at: clock,
        start: lost ? undefined : at(1 + i * 4 + elapsedMs / 3600000),
        elapsedMs: lost ? undefined : elapsedMs,
        state: lost ? 'missing' : scope === 'delivery' ? 'delivered' : 'resolved',
      }
    }
    return {
      id,
      state: stage ?? 'development',
      at: clock,
      overdue: scope === 'overdue',
      blocked: scope === 'blocked',
    }
  })
  return {
    format: 'io.vibeone.project-flow.v1',
    demo: true,
    project: 'SHOP',
    captured,
    revision: 'a'.repeat(64),
    days,
    from: usageDates(captured, days)[0] + 'T00:00:00.000Z',
    stages: queue,
    delivery,
    recovery,
    deploy,
    rollback,
    active,
    page: { scope, offset, stage, total, items: rows.slice(offset, offset + 20) },
  }
}
export function FlowStudy() {
  const [dark, toggle] = useState(false),
    [open, enter] = useState(true),
    [mode, set] = useState('normal'),
    [query, change] = useState(base),
    [visit, show] = useState('')
  return (
    <main style={{ maxWidth: 980, margin: '24px auto', padding: '0 18px' }}>
      <header className="section-title">
        <h1>{open ? '交付度量' : '发布中心'}</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      {!open ? (
        <button className="outline" onClick={() => enter(true)}>
          <ChartColumn size={16} />
          交付度量
        </button>
      ) : (
        <>
          <button className="outline" onClick={() => enter(false)}>
            返回发布中心
          </button>{' '}
          <select
            className="source-select"
            aria-label="模拟状态"
            value={mode}
            onChange={(e) => {
              set(e.target.value)
              change(base)
              show('')
            }}
          >
            {Object.entries({
              normal: '正常',
              empty: '无数据',
              missing: '缺失时长',
              loading: '加载',
              failed: '版本已变更',
              denied: '权限不足',
            }).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <div style={{ marginTop: 18 }}>
            {visit && <output>{visit}</output>}
            {mode === 'denied' ? (
              <p>仅项目管理员和产品人员可以查看交付度量。</p>
            ) : (
              <ProjectFlow
                data={mode === 'loading' ? undefined : dataFor(query, mode)}
                selection={query}
                change={change}
                loading={mode === 'loading'}
                failed={mode === 'failed'}
                reload={() => {
                  set('normal')
                  change(base)
                }}
                visit={(target, id, delivery) =>
                  show(target + '/' + id + (delivery ? '/delivery' : ''))
                }
              />
            )}
          </div>
        </>
      )}
    </main>
  )
}
