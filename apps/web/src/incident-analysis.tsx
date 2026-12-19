import { Bot } from 'lucide-react'
import type { incidentSummary } from '../../../packages/contracts/incident-review.ts'
import './incident-view.css'
type Summary = ReturnType<typeof incidentSummary>
const source = { manual: '手动上报', monitor: '定时巡检', alertmanager: 'Alertmanager' }
const severity = { critical: '严重', warning: '警告', info: '信息' }
const status = { open: '未认领', acknowledged: '已认领', resolved: '已解决' }
export const analysisPrompt =
  '请结合需求与仓库，列出可能的促成因素、可以证伪的假设和低风险的核查步骤。明确哪些证据仍然缺失，并给出可验证的整改建议。不要假定故障已恢复。'
export function AnalysisEntry({ open }: { open: () => void }) {
  return (
    <div className="case-ledger">
      <button className="outline small" onClick={open}>
        <Bot size={15} />
        SRE 只读分析
      </button>
      <p className="muted">
        为关联需求准备一次分析。可先预览信息范围，提交后才会调用已配置的官方 SDK。
      </p>
    </div>
  )
}
export function AnalysisPreview({ summary: s, version }: { summary: Summary; version: number }) {
  return (
    <div className="case-view">
      <h3>事件摘要 · v{version}</h3>
      <p className="case-snippet">
        {source[s.origin]} · {severity[s.severity]} · {status[s.status]} · {s.updateCount} 条记录
        {s.acknowledgedAfterSeconds !== undefined &&
          '\n首次认领用时 ' + s.acknowledgedAfterSeconds + ' 秒'}
        {s.resolvedAfterSeconds !== undefined && '\n解决用时 ' + s.resolvedAfterSeconds + ' 秒'}
      </p>
      <p className="muted">
        在常规需求和仓库上下文之外，仅附加以上事件信息。不附加告警标题、详情、处置正文或人员身份。结果需人工核实。
      </p>
    </div>
  )
}

export function AnalysisState({ reason }: { reason: string }) {
  return (
    <div className="case-ledger" role="status">
      <strong>SRE 只读分析</strong>
      <p className="muted">{reason}</p>
    </div>
  )
}
export function AnalysisEvidence({
  summary,
  version,
  stale,
  visit,
}: {
  summary: Summary
  version: number
  stale: boolean
  visit: () => void
}) {
  return (
    <div className="case-evidence">
      <AnalysisPreview summary={summary} version={version} />
      {stale && (
        <p className="warn">需求或事件已更新，请核对当前状态。此结果只对应执行时的版本。</p>
      )}
      <button className="link" onClick={visit}>
        查看关联事件
      </button>
    </div>
  )
}
