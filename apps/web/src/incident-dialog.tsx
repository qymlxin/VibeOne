import { lazy, Suspense, useRef, useState } from 'react'
import type { IncidentCommand } from '../../../packages/contracts/commands.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import {
  allowed,
  stageRoles,
  isActive,
  type Requirement,
} from '../../../packages/contracts/model.ts'
import { analysisPrompt, AnalysisEntry, AnalysisState } from './incident-analysis.tsx'
import {
  incidentSummary,
  type IncidentAnalysis,
  type IncidentSnapshot,
  type LogKind,
} from '../../../packages/contracts/incident-review.ts'
import { caseTitles, IncidentPanel, type Intent } from './incident-view.tsx'
import { IncidentFields } from './incident-fields.tsx'
import { useApp, useEndpoint } from './api.ts'
import { Form, Modal, Waiting, value, type Close } from './ui.tsx'
import { revision } from './forms.tsx'

const QueueRun = lazy(() => import('./agents.tsx').then((m) => ({ default: m.QueueRun })))
type AnalysisDraft = { item: Requirement; incident: IncidentAnalysis }
function analysisBlock(data: Detail | undefined) {
  if (!data) return '正在核对关联需求…'
  if (data.item.status === 'withdrawn') return '关联需求已撤回，无法发起分析。'
  if (!stageRoles[data.item.stage].includes('sre')) return '该需求当前阶段不支持 SRE 分析。'
  if (data.runs.some(isActive)) return '已有 AI 执行，请在当前执行结束后发起。'
}
type Draft = { intent: Intent; snapshot: IncidentSnapshot }
function command({ intent, snapshot }: Draft, form: FormData): IncidentCommand {
  const ref = revision(snapshot.incident)
  const note = value(form, 'note')
  switch (intent.kind) {
    case 'log':
      return { type: 'incident.log', ...ref, kind: value(form, 'kind') as LogKind, note }
    case 'handover':
      return { type: 'incident.handover', ...ref, to: value(form, 'to'), note }
    case 'follow':
      return { type: 'incident.followUp', ...ref, content: 'actions' }
    case 'correct':
    case 'review': {
      const owners = form.getAll('owner'),
        due = form.getAll('due')
      return {
        type: 'incident.review',
        ...ref,
        impact: value(form, 'impact'),
        causeStatus: value(form, 'causeStatus') as 'confirmed' | 'investigating',
        cause: value(form, 'cause'),
        recovery: value(form, 'recovery'),
        noAction: value(form, 'noAction') || undefined,
        reason: value(form, 'reason') || undefined,
        actions: form.getAll('title').map((t, n) => ({
          title: String(t).trim(),
          owner: String(owners[n]),
          due: String(due[n]),
        })),
      }
    }
    default: {
      if (!('action' in intent)) throw Error('请重新选择操作')
      const kind = intent.kind
      return {
        type: 'incident.action',
        ...ref,
        action: intent.action.id,
        note,
        change:
          kind === 'assign'
            ? { kind, owner: value(form, 'owner'), due: value(form, 'due') }
            : { kind },
      }
    }
  }
}
const results: Record<Intent['kind'], string> = {
  log: '已记录进展',
  handover: '事件已交接',
  review: '复盘已发布',
  correct: '复盘已修订',
  follow: '已生成整改跟进收件',
  report: '进度已提交',
  assign: '分工已更新',
  verify: '整改已验证',
  waive: '已记录停止理由',
  reopen: '整改已重新打开',
}

export function IncidentDialog({ id, close }: Close & { id: string }) {
  const { ws, apply, workspaceStale } = useApp()
  const [draft, set] = useState<Draft>()
  const [analysis, prepare] = useState<AnalysisDraft>()
  const origin = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  )
  const focusAfterClose = () =>
    origin.current?.isConnected
      ? origin.current
      : document.querySelector<HTMLElement>('.case-toolbar button[aria-pressed=true]')
  const query = useEndpoint<IncidentSnapshot>('/incidents/' + id + '/review', 12_000)
  const snapshot = query.data
  const bad = workspaceStale || !!query.error
  const linked = allowed(ws.member, 'operator') && snapshot?.incident.requirement
  const detail = useEndpoint<Detail>(linked ? '/requirements/' + linked : '', 12_000)
  const reason = detail.error ? '关联需求暂时不可用，请稍后重试。' : analysisBlock(detail.data)
  function back() {
    set(undefined)
    prepare(undefined)
    void query.refetch()
  }
  if (analysis) {
    const changed =
      bad ||
      !linked ||
      snapshot?.incident.version !== analysis.incident.version ||
      detail.data?.item.version !== analysis.item.version
    return (
      <Suspense
        fallback={
          <Modal title="SRE 只读分析" close={close}>
            <Waiting />
          </Modal>
        }
      >
        <QueueRun
          item={analysis.item}
          instruction={analysisPrompt}
          close={close}
          analysis={{
            snapshot: analysis.incident,
            back,
            focus: focusAfterClose,
            blocked: changed ? '事件或需求已变化，请返回核对后重新发起。' : reason,
          }}
        />
      </Suspense>
    )
  }
  if (draft) {
    const { kind } = draft.intent
    const stale = snapshot?.incident.version !== draft.snapshot.incident.version
    return (
      <Form
        title={caseTitles[kind]}
        close={close}
        wide
        back={back}
        focusAfterClose={focusAfterClose}
        disabled={bad || stale}
        danger={kind === 'waive'}
        success={results[kind]}
        submit={kind === 'follow' ? '放入收件箱' : caseTitles[kind]}
        send={async (form, _, key) => {
          if (bad || stale) throw Error('内容已更新，请返回核对')
          try {
            await apply(command(draft, form), key)
          } catch (e) {
            void query.refetch()
            throw e
          }
        }}
      >
        {(bad || stale) && (
          <p className="error" role="alert">
            {stale
              ? '事件已更新，请保留需要的内容，返回核对后重新填写。'
              : '暂时无法核实最新状态，请保留已填内容，等待连接恢复。'}
          </p>
        )}
        <IncidentFields staff={ws.members} snapshot={draft.snapshot} intent={draft.intent} />
      </Form>
    )
  }
  return (
    <Modal title="处置与复盘" close={close} wide focusAfterClose={focusAfterClose}>
      {!snapshot || bad ? (
        <Waiting
          error={query.error ?? (workspaceStale ? new Error('工作空间暂时不可用') : undefined)}
          retry={query.refetch}
        />
      ) : (
        <div className="form-frame">
          <div className="form-fields">
            <IncidentPanel
              snapshot={snapshot}
              me={ws.member}
              staff={ws.members}
              edit={(intent) => set({ intent, snapshot })}
              ai={
                linked &&
                (reason ? (
                  <AnalysisState reason={reason} />
                ) : (
                  <AnalysisEntry
                    open={() => {
                      if (!detail.data || reason) return
                      const i = snapshot.incident
                      prepare({
                        item: detail.data.item,
                        incident: { ...revision(i), summary: incidentSummary(i) },
                      })
                    }}
                  />
                ))
              }
            />
          </div>
        </div>
      )}
    </Modal>
  )
}
