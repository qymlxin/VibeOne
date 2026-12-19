import { useState } from 'react'
import { MonitorView, MonitorNote } from '../../apps/web/src/monitor-view.tsx'
import '../../apps/web/src/form-frame.css'
export function MonitorStudy({ Modal }) {
  const [mode, set] = useState('incident'),
    [dark, theme] = useState(false),
    [failed, fail] = useState(false),
    [pause, hold] = useState({})
  const rows =
    mode === 'empty'
      ? []
      : Array.from({ length: 24 }, (_, i) => ({
          at: new Date(Date.now() - (24 - i) * 60000).toISOString(),
          latencyMs: 78 + i,
          status: i < 21 ? 'healthy' : i === 21 ? 'unknown' : 'unhealthy',
        }))
  if (mode === 'recovering') rows.at(-1).status = 'healthy'
  const data = {
    interval: 60,
    failures: 3,
    recoveries: 2,
    severity: 'critical',
    streak: mode === 'recovering' ? 1 : 3,
    samples: rows,
    summary: rows.length ? 'HTTP 503' : undefined,
    due: new Date(Date.now() + 60000).toISOString(),
    late: mode === 'late',
    hold: mode === 'hold',
    incident: ['incident', 'recovering'].includes(mode) ? 'event' : undefined,
    ...pause,
  }
  const name = '订单服务 · 灰度环境'
  return (
    <main className="group-study">
      <h1>资源检查</h1>
      <section className="record">
        <strong>{name}</strong>
        <p>业务探针 · 平台工程 · orders-api</p>
        <MonitorView
          data={data}
          name={name}
          Modal={Modal}
          visit={() => set('linked')}
          act={
            mode === 'viewer'
              ? undefined
              : async (input) => {
                  await new Promise((r) => setTimeout(r, 350))
                  if (failed) {
                    fail(false)
                    throw Error('规则已变化，请刷新后核对。')
                  }
                  if (input)
                    hold({
                      reason: input.reason,
                      actor: '运维人员',
                      until: new Date(Date.now() + input.minutes * 60000).toISOString(),
                    })
                  else {
                    hold({})
                    set('empty')
                  }
                }
          }
        />
        <button className="outline small">立即检查</button>
      </section>
      {data.incident && <MonitorNote managed />}
      {mode === 'linked' && <p>事件详情</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 32 }}>
        <select
          aria-label="模拟状态"
          className="source-select"
          value={mode}
          onChange={(e) => {
            set(e.target.value)
            hold({})
          }}
        >
          {Object.entries({
            empty: '暂无样本',
            viewer: '仅查看',
            incident: '告警中',
            recovering: '恢复中',
            hold: '恢复后待启用',
            late: '巡检延迟',
          }).map(([v, t]) => (
            <option value={v} key={v}>
              {t}
            </option>
          ))}
        </select>
        <button className="outline" onClick={() => fail(true)}>
          模拟下次失败
        </button>
        <button
          className="outline"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </div>
    </main>
  )
}
