import { useState, useEffect } from 'react'
import { Cable, RefreshCw } from 'lucide-react'
import { RouteChanges } from '../../apps/web/src/gateway-compare.tsx'
import '../../apps/web/src/runtime-target.css'
const labels = {
  empty: '缺少匹配的构建制品。',
  idle: '提交前需核验线上路径、响应标记和候选上游。',
  busy: '核对线上标记和各路径上游，接收器请求限时 27 秒。',
  timeout: '网关核验超时。请核查上游能否在 2.5 秒内响应，以及代理等待时长，再重试。',
  ready: '已核对 2 条路径。回退版本已核验，10 分钟内有效。',
}
const previous = [
  { prefix: '/orders/', traffic: [{ pool: 'blue', weight: 100 }] },
  { prefix: '/billing/', traffic: [{ pool: 'stable', weight: 100 }] },
]
const proposed = [
  {
    prefix: '/orders/',
    traffic: [
      { pool: 'blue', weight: 75 },
      { pool: 'green', weight: 25 },
    ],
  },
  previous[1],
]
export function GatewayBudgetStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [open, toggle] = useState(false)
  const [state, show] = useState('idle')
  const [attempts, count] = useState(0)
  const busy = state === 'busy',
    ready = state === 'ready'
  useEffect(() => {
    if (!busy || !open) return
    const timer = setTimeout(
      () => show(attempts === 1 ? 'timeout' : 'ready'),
      attempts === 1 ? 1600 : 360,
    )
    return () => clearTimeout(timer)
  }, [busy, open, attempts])
  const check = () => {
    if (busy || state === 'empty') return
    count((n) => n + 1)
    show('busy')
  }
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>订单服务</h1>
        <button
          className="outline"
          onClick={() => {
            theme(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          切换主题
        </button>
      </header>
      <button
        className="primary"
        onClick={() => {
          show('idle')
          count(0)
          toggle(true)
        }}
      >
        创建发布计划
      </button>
      {open && (
        <Modal title="创建发布计划 · SHOP-45" close={() => toggle(false)}>
          <form
            className="form-frame"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready) toggle(false)
            }}
          >
            <div className="form-fields">
              <fieldset>
                <label>
                  目标环境
                  <select
                    value={state === 'empty' ? 'empty' : 'edge'}
                    onChange={(e) => show(e.target.value === 'empty' ? 'empty' : 'idle')}
                  >
                    <option value="edge">订单网关 · 生产</option>
                    <option value="empty">预演网关 · 无构建制品</option>
                  </select>
                </label>
                <section className="runtime-target" aria-label="部署目标">
                  <header>
                    <Cable size={16} aria-hidden />
                    <strong>Traefik · orders</strong>
                    <span>更新动态路由</span>
                  </header>
                  <div className="runtime-scope">orders.example /</div>
                  <div className="runtime-diff">
                    <div className="runtime-version">
                      <span>回退版本</span>
                      {ready ? <code>776612dd3ade</code> : <span>待核验</span>}
                    </div>
                    <div className="runtime-version">
                      <span>发布版本</span>
                      {state !== 'empty' ? <code>aba237bf0741</code> : <span>待核验</span>}
                    </div>
                  </div>
                  {ready && <RouteChanges previous={previous} proposed={proposed} />}
                  <div className="runtime-preview">
                    <button
                      type="button"
                      className="outline small"
                      aria-describedby="probe-help"
                      disabled={state === 'empty'}
                      aria-disabled={busy || undefined}
                      aria-busy={busy || undefined}
                      onClick={busy ? undefined : check}
                      style={busy ? { cursor: 'wait' } : undefined}
                    >
                      <RefreshCw size={13} aria-hidden />
                      {busy ? '正在核验' : ready ? '重新核验' : '核验变更'}
                    </button>
                    <span
                      role="status"
                      style={state === 'timeout' ? { color: 'var(--bad)' } : undefined}
                      id="probe-help"
                    >
                      {labels[state]}
                    </span>
                  </div>
                  <details>
                    <summary>完整摘要与策略指纹</summary>
                    <code>策略 · sha256:{'8'.repeat(64)}</code>
                  </details>
                </section>
                <label>
                  策略与回滚条件
                  <textarea rows={2} defaultValue="观察支付成功率，异常时申请回滚。" />
                </label>
              </fieldset>
            </div>
            <footer className="actions">
              <span className="grow" />
              <button className="primary" disabled={!ready} type="submit">
                提交审批
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </main>
  )
}
