import { useState } from 'react'
import { MonitorView, MonitorNote } from '../../apps/web/src/monitor-view.tsx'
import '../../apps/web/src/form-frame.css'
export function MonitorStudy({ Modal }) {
  const [mode, set] = useState('incident'),
    [dark, theme] = useState(false),
    [failed, fail] = useState(false),
    [pause, hold] = useState({})
  const [filter, show] = useState('')
  const rows =
    mode === 'empty'
      ? []
      : Array.from({ length: 24 }, (_, i) => ({
          at: new Date(Date.now() - (24 - i) * 60000).toISOString(),
          latencyMs: 78 + i,
          status: i < 21 ? 'healthy' : i === 21 ? 'unknown' : 'unhealthy',
        }))
  if (mode === 'recovering') rows.at(-1).status = 'healthy'
  const domain = filter === 'TLS 证书' || filter === 'DNS 记录'
  const job = filter === 'Kubernetes 对象'
  const data = {
    interval: 60,
    failures: 3,
    recoveries: 2,
    severity: 'critical',
    streak: mode === 'recovering' ? 1 : 3,
    samples: rows,
    summary: !rows.length
      ? undefined
      : job
        ? 'Job · 完成已超过 60 分钟'
        : !domain
          ? 'HTTP 503'
          : filter === 'DNS 记录'
            ? 'DNS A · 预期 2 条 · 缺少 1 条 · 新增 1 条'
            : 'TLS · 剩余 7 天 · 要求 ≥ 30 天 · 2027-01-03 08:00:00 UTC 到期',
    due: new Date(Date.now() + 60000).toISOString(),
    late: mode === 'late',
    hold: mode === 'hold',
    incident: ['incident', 'recovering'].includes(mode) ? 'event' : undefined,
    ...pause,
  }
  const name = job ? '迁移验收' : domain ? '订单网关 · ' + filter : '订单服务 · 灰度环境'
  return (
    <main className="group-study">
      <h1>资源检查</h1>
      <select
        aria-label="资源类型"
        className="source-select"
        style={{ maxWidth: '100%', marginBlock: 12 }}
        value={filter}
        onChange={(e) => show(e.target.value)}
      >
        <option value="">全部资源 · 1</option>
        {[
          'HTTP',
          'TLS 证书',
          'DNS 记录',
          'Kubernetes 对象',
          'MySQL',
          'Redis',
          'Elasticsearch / OpenSearch',
          'Grafana Tempo',
        ].map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
      {mode === 'none' ? (
        <div className="empty">项目尚未配置资源。管理员可在「接入配置」中添加检查。</div>
      ) : filter && filter !== 'HTTP' && !domain && !job ? (
        <div className="empty">未找到符合条件的资源。</div>
      ) : (
        <>
          <section className="record">
            <strong>{name}</strong>
            {job && (
              <span
                style={{
                  marginInlineStart: 8,
                  background: 'var(--soft)',
                  color: 'var(--warn)',
                  borderRadius: 5,
                  fontSize: 12,
                  padding: '2px 8px',
                }}
              >
                已过期
              </span>
            )}
            <p>
              {job
                ? 'Kubernetes · Job · 平台组 · orders-job'
                : domain
                  ? filter + ' · 平台工程 · orders-edge'
                  : '业务探针 · 平台工程 · orders-api'}
            </p>
            {job && (
              <p>
                Job · 成功 1 次 · 2026-12-18 22:45:00 UTC 完成 · 有效期 45
                分钟。上次检查已过期，请重新检查。
              </p>
            )}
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
        </>
      )}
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
            none: '尚未配置资源',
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
