import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import '../../apps/web/src/receiver-view.css'
import '../../apps/web/src/gateway-view.css'
import './gateway-prefix-study.css'

const prefixOk = (value) => value.length <= 90 && /^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(value)
const label = (enabled) => (enabled ? '移除前缀' : '保留前缀')
function Upstream({ prefix, enabled, probe, onChange }) {
  const help = useId()
  const valid = prefixOk(prefix)
  const root = prefix === '/'
  const live = valid ? prefix + probe.slice(1) : ''
  return (
    <div className="gt-forward">
      {onChange ? (
        <label className="connector-choice">
          <input
            type="checkbox"
            aria-describedby={help}
            checked={enabled}
            disabled={!enabled && (!valid || root)}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>转发时移除前缀</span>
        </label>
      ) : (
        <strong>{label(enabled)} · 由接收器策略固定</strong>
      )}
      <small id={help}>
        {!valid
          ? '先填写完整路径，如 /orders/。'
          : root
            ? '根路径只能保留前缀。'
            : enabled
              ? '上游从根路径提供服务，保留查询参数。'
              : '上游接收完整请求路径。'}
      </small>
      {valid && (
        <div className="gt-example" role="status">
          <div>
            <span>{onChange ? '网关检查' : '网关示例'}</span>
            <code>{live}</code>
          </div>
          <div>
            <span>{onChange ? '上游检查' : '上游示例'}</span>
            <code>{enabled ? probe : live}</code>
          </div>
        </div>
      )}
    </div>
  )
}
export function GatewayPrefixStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [rows, set] = useState([
    { prefix: '/orders/', enabled: false },
    { prefix: '/orders/admin/', enabled: false },
    { prefix: '/', enabled: false },
  ])
  const [i, select] = useState(0)
  const [mode, view] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const heading = useRef(null)
  const issue = useRef(null)
  const row = rows[i]
  const edit = mode === 'edit',
    locked = mode === 'locked',
    rollback = mode === 'rollback'
  useLayoutEffect(() => {
    if (error) issue.current?.focus()
  }, [error])
  useLayoutEffect(() => {
    if (mode) heading.current?.focus()
  }, [mode])
  function update(patch) {
    fail('')
    set(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)))
  }
  function close() {
    fail('')
    view('')
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    if (!edit) {
      view(locked ? 'compare' : rollback ? 'compare' : mode === 'review' ? 'locked' : 'rollback')
      return
    }
    const bad = rows.find((r) => !prefixOk(r.prefix))
    const message = bad
      ? '请填写完整的路径前缀。'
      : rows.some((r) => r.prefix === '/' && r.enabled)
        ? '根路径不能移除前缀，请取消勾选或填写其他路径。'
        : new Set(rows.map((r) => r.prefix)).size !== rows.length
          ? '每条路径的前缀须唯一。'
          : ''
    if (message) {
      if (error === message) issue.current?.focus()
      fail(message)
      return
    }
    wait(true)
    await new Promise((resolve) => setTimeout(resolve, 450))
    wait(false)
    view('review')
  }
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>发布与网关</h1>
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
      <button className="primary" onClick={() => view('edit')}>
        接入向导
      </button>
      {mode && (
        <Modal title="部署接收器 · Traefik" close={close}>
          <form className="form-frame receiver-form" onSubmit={submit}>
            <div className="form-fields">
              <header className="receiver-step">
                <h3 ref={heading} tabIndex={-1}>
                  {edit
                    ? '运行策略'
                    : locked
                      ? '调整分流'
                      : mode === 'review'
                        ? '核对与下载'
                        : rollback
                          ? '回滚分流'
                          : '分流对比'}
                </h3>
                <small>shop.example</small>
              </header>
              {error && (
                <div role="alert" className="connection-warning" ref={issue} tabIndex={-1}>
                  {error}
                </div>
              )}
              <fieldset disabled={busy}>
                {edit || locked ? (
                  <section className="gt-matrix" aria-label="逐路径分流">
                    <header className="gt-count">
                      <strong>分流路径 · {rows.length}</strong>
                    </header>
                    <div className="gt-nav">
                      <select
                        aria-label="编辑路径"
                        value={i}
                        onChange={(e) => {
                          fail('')
                          select(+e.target.value)
                        }}
                      >
                        {rows.map((r, n) => (
                          <option value={n} key={n}>
                            {n + 1}. {r.prefix || '待填写'} · 100%{r.enabled ? ' · 移除前缀' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    {edit && (
                      <label>
                        路径前缀
                        <input
                          name="prefix"
                          value={row.prefix}
                          onChange={(e) => update({ prefix: e.target.value })}
                          placeholder="/orders/"
                          maxLength={90}
                        />
                        <small>以斜线开头和结尾，优先匹配最长的完整路径段。</small>
                      </label>
                    )}
                    <Upstream
                      prefix={row.prefix}
                      probe={edit ? '/healthz' : '/42?detail=1'}
                      enabled={row.enabled}
                      onChange={edit ? (enabled) => update({ enabled }) : undefined}
                    />
                    <div className="receiver-label">
                      <strong>上游权重</strong>
                      <span className="grow" />
                      <strong>合计 100%</strong>
                    </div>
                    <div className="receiver-meter">
                      <span style={{ width: locked ? '75%' : '100%' }} />
                      <span style={{ width: locked ? '25%' : '0%' }} />
                    </div>
                    <div className="gt-weight">
                      <span>blue</span>
                      <input
                        type="text"
                        aria-label="blue 权重 %"
                        readOnly
                        value={locked ? '75' : '100'}
                      />
                      <span>%</span>
                    </div>
                    <div className="gt-weight">
                      <span>green</span>
                      <input
                        type="text"
                        aria-label="green 权重 %"
                        readOnly
                        value={locked ? '25' : '0'}
                      />
                      <span>%</span>
                    </div>
                  </section>
                ) : (
                  <section className="gt-changes">
                    {rows.map((r, n) => (
                      <div key={r.prefix} className="gt-change">
                        <div>
                          <code>{r.prefix}</code>
                          <span>{label(r.enabled)}</span>
                        </div>
                        {mode !== 'review' && !n && (
                          <div>
                            <span>{rollback ? '原发布' : '当前'}</span>
                            <strong>{rollback ? 'blue 75% · green 25%' : 'blue 100%'}</strong>
                          </div>
                        )}
                        <div>
                          <span>
                            {mode === 'review' || n ? '分流' : rollback ? '回滚到' : '候选'}
                          </span>
                          <strong>
                            {mode === 'review' || n || rollback
                              ? 'blue 100%'
                              : 'blue 75% · green 25%'}
                          </strong>
                        </div>
                      </div>
                    ))}
                    <p>修改转发方式需要重新绑定接收器策略。</p>
                  </section>
                )}
              </fieldset>
            </div>
            <footer className="actions">
              <button
                className="outline"
                type="button"
                disabled={busy}
                onClick={edit ? close : () => view('edit')}
              >
                <ArrowLeft size={14} />
                {edit ? '取消' : '上一步'}
              </button>
              <span className="grow" />
              <button type="submit" className="primary" disabled={busy}>
                {busy
                  ? '正在核对…'
                  : edit
                    ? '核对配置'
                    : mode === 'review'
                      ? '调整分流'
                      : locked
                        ? '比较变更'
                        : rollback
                          ? '查看发布'
                          : '查看回滚'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </main>
  )
}
