import { useState } from 'react'
import type { RuntimeSummary, Requirement } from '../../../packages/contracts/model.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import { useApp, request, failure } from './api.ts'
import { probeText, when } from './labels.ts'
import './telemetry.css'

function Samples({ data, shared = false }: { data: RuntimeSummary; shared?: boolean }) {
  const { critical, warning, info } = data.unresolved
  return (
    <details open={!shared}>
      <summary>
        {shared ? '本次已共享的运维摘要' : '查看摘要'} · {data.environment}
      </summary>
      <p>
        未解决事件 · 严重 {critical}　警告 {warning}　提示 {info}
      </p>
      {data.checks.map((c) => (
        <article key={c.resource}>
          <strong>{c.resource}</strong>
          <span>
            {c.status === 'unchecked'
              ? '未检查'
              : (c.currentDeployment ? '本次部署' : '其他检查') +
                ' · ' +
                probeText[c.status] +
                (c.stale ? ' · 已过期' : '')}
          </span>
          {c.startedAt && (
            <p>
              {when(c.startedAt)} · {c.measurement}
            </p>
          )}
        </article>
      ))}
    </details>
  )
}
export function SharedSummary({ data }: { data: RuntimeSummary }) {
  return (
    <section className="telemetry">
      <Samples data={data} shared />
    </section>
  )
}
export function RuntimeChoice({
  initial,
  item,
  loading,
}: {
  initial: NonNullable<Detail['runtime']>
  item: Requirement
  loading: (busy: boolean) => void
}) {
  const { url } = useApp()
  const [preview, set] = useState(initial),
    [checked, toggle] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [loaded, refreshed] = useState(false)
  async function reload() {
    if (busy) return
    wait(true)
    loading(true)
    toggle(false)
    fail('')
    refreshed(false)
    try {
      const fresh = await request<Detail>(url + '/requirements/' + item.id)
      if (fresh.item.version !== item.version || !fresh.runtime)
        throw Error('需求已变化，请关闭弹窗并核对最新版本。')
      set(fresh.runtime)
      refreshed(true)
    } catch (error) {
      fail(failure(error))
    } finally {
      wait(false)
      loading(false)
    }
  }
  return (
    <section className="telemetry">
      <label>
        <input
          name="runtime"
          type="checkbox"
          value={preview.digest}
          checked={checked}
          onChange={(e) => {
            toggle(e.target.checked)
            refreshed(false)
          }}
          disabled={busy || !!error}
        />
        附带运维摘要
      </label>
      <p>仅本次提交给所选 SDK。摘要不包含日志、告警正文或连接信息。</p>
      <Samples data={preview.summary} />
      <button className="link" type="button" onClick={reload} disabled={busy}>
        {busy ? '刷新中…' : '刷新摘要'}
      </button>
      {loaded && <span role="status">已刷新，请重新选择是否附带。</span>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
