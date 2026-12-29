import { useState } from 'react'
import { Activity, CircleCheckBig, Moon, Sun } from 'lucide-react'
import './telemetry.css'
export function TelemetryStudy() {
  const [dark, theme] = useState(false),
    [mode, set] = useState('full'),
    [checked, toggle] = useState(false)
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>运维分析</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <div className="filters">
        {[
          ['full', '有数据'],
          ['empty', '无结果'],
          ['changed', '已变化'],
        ].map(([k, v]) => (
          <button
            key={k}
            className={mode === k ? 'selected' : ''}
            onClick={() => {
              set(k)
              toggle(false)
            }}
          >
            {v}
          </button>
        ))}
      </div>
      <section className="telemetry">
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => toggle(e.target.checked)} />
          附带运维摘要
        </label>
        <p>仅本次提交给所选 SDK。摘要不包含日志、告警正文或连接信息。</p>
        <details open>
          <summary>查看摘要 · preview</summary>
          <p>未解决事件 · 严重 {mode === 'empty' ? 0 : 1}　警告 0　提示 0</p>
          <article>
            <strong>order-api</strong>
            <span>{mode === 'empty' ? '未检查' : '本次部署 · 健康'}</span>
            {mode !== 'empty' && <p>12 月 19 日 14:06 · HTTP 200</p>}
          </article>
          <article>
            <strong>main-db</strong>
            <span>未检查</span>
          </article>
        </details>
      </section>
      {mode === 'changed' && <p role="alert">运维摘要已更新，请重新核对。</p>}
      <button
        className="primary"
        onClick={() => (mode === 'changed' ? set('full') : set('queued'))}
      >
        {mode === 'changed' ? '刷新摘要' : '提交执行'}
      </button>
      {mode === 'queued' && <p role="status">{checked ? '已附带本次摘要' : '未附带摘要'}</p>}
      <h2>监控与插件</h2>
      <div className="scrape-row">
        <Activity size={16} />
        <div>
          <strong>Prometheus</strong>
          <div>/api/metrics/VO</div>
        </div>
        <span>
          <CircleCheckBig size={14} />
          已配置
        </span>
      </div>
    </main>
  )
}
