import { FileJson, Download } from 'lucide-react'
import './evidence.css'
type Summary = {
  id: string
  version: number
  closed: string
  operator: string
  sequence: number
  sha256: string
  counts: {
    sources: number
    designs: number
    tasks: number
    runs: number
    decisions: number
    checks: number
    attempts: number
    observations: number
    recoveries: number
  }
}
export function ExportDetails({ summary, download }: { summary: Summary; download: () => void }) {
  const { counts } = summary
  const facts = [
    ['工单与消息', counts.sources + ' 条来源'],
    ['方案与任务', counts.designs + ' 版方案 · ' + counts.tasks + ' 项任务'],
    ['AI 协作', counts.runs + ' 次执行'],
    ['评审与验收', counts.decisions + ' 项结论 · ' + counts.checks + ' 次实测'],
    ['部署与回滚', counts.attempts + ' 次下发'],
    ['上线观察', counts.observations + ' 项检查 · ' + counts.recoveries + ' 次恢复'],
  ]
  return (
    <section className="delivery-file">
      <div className="file-meta">
        <FileJson size={21} aria-hidden />
        <div>
          <strong>
            {summary.id} · 版本 {summary.version}
          </strong>
          <small>
            {summary.closed} · {summary.operator} 交付 · 审计 #{summary.sequence}
          </small>
        </div>
      </div>
      <dl>
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="file-hash">
        SHA-256<code>{summary.sha256}</code>
      </div>
      <p>含成员和内部资源标识，仅限授权使用。档案中不含原始消息、代码、日志与实测原文。</p>
      <div className="file-actions">
        <button type="button" className="primary" onClick={download}>
          <Download size={15} />
          下载 JSON
        </button>
      </div>
    </section>
  )
}
export async function verifiedBytes(snapshot: unknown, expected?: string) {
  const data = new TextEncoder().encode(JSON.stringify(snapshot))
  if (!crypto.subtle) throw new Error('请在 HTTPS 或本机回环地址下校验档案。')
  const bytes = await crypto.subtle.digest('SHA-256', data)
  const hash = Array.from(new Uint8Array(bytes), (c) => c.toString(16).padStart(2, '0')).join('')
  if (expected !== undefined && hash !== expected) throw new Error('档案校验失败')
  return { data, hash }
}
export function downloadJson(data: Uint8Array<ArrayBuffer>, filename: string) {
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
