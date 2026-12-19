import { useState } from 'react'
import { CornerDownRight, RotateCcw } from 'lucide-react'
import {
  readyTask,
  type AcceptanceCheck,
  type Actor,
  type Decision,
  type Task,
} from '../../../packages/contracts/model.ts'
import { criterionNumbers } from '../../../packages/contracts/criteria-map.ts'
import { taskText, when } from './labels.ts'
import {
  affectedTaskIds,
  openStandards,
  type CompletionProof,
  type ManualRework,
  type ReworkImpact,
} from '../../../packages/contracts/rework.ts'
import './rework.css'

type Plan = { tasks: Task[]; members: Actor[] }
type Reader = (revision: number, task: string) => Promise<CompletionProof>
function owners(members: Actor[]) {
  const seen = new Set<string>()
  const names = new Map<string, string>()
  const repeated = new Set<string>()
  for (const m of members) {
    if (seen.has(m.name)) repeated.add(m.name)
    seen.add(m.name)
    names.set(m.id, m.name)
  }
  return (id: string) => {
    const name = names.get(id)
    return name && repeated.has(name) ? name + '（' + id + '）' : (name ?? id)
  }
}

function Standards({
  criteria,
  checks,
  revision,
}: {
  criteria: string[]
  checks: AcceptanceCheck[]
  revision?: number
}) {
  const open = openStandards(criteria, checks, revision)
  if (!open.length) return null
  return (
    <details className="rw-standards" open={open.length <= 3}>
      <summary>需复核的验收标准 · {open.length} 条</summary>
      {open.map(({ title, index, verdict }) => (
        <div key={index}>
          <span className={verdict === 'failed' ? 'rw-failed' : ''}>
            {index + 1} ·{' '}
            {verdict === 'failed' ? '未通过' : verdict === 'blocked' ? '受阻' : '未检查'}
          </span>
          <span>{title}</span>
        </div>
      ))}
    </details>
  )
}

type Acceptance = { criteria: string[]; checks: AcceptanceCheck[]; revision?: number }
export function ReworkPreview({
  tasks,
  members,
  manual,
  acceptance,
}: Plan & { manual?: string; acceptance?: Acceptance }) {
  const [chosen, set] = useState<string[]>([])
  const selected = manual ? [manual] : chosen
  const affected = new Set(affectedTaskIds(tasks, selected))
  const invalidated = tasks.filter((t) => affected.has(t.id) && t.evidence).length
  const name = owners(members)
  return (
    <div className="rw-preview">
      {acceptance && <Standards {...acceptance} />}
      <h3>{manual ? '重开影响' : '重开的任务'}</h3>
      <div className="rw-summary" aria-live="polite">
        {!selected.length ? (
          '选择直接返工的任务。依赖它们的下游任务也将回到待开始。'
        ) : (
          <>
            直接选择 {selected.length} 项 · 下游 {affected.size - selected.length} 项 · 失效证据{' '}
            {invalidated} 份
          </>
        )}
      </div>
      {tasks
        .filter((t) => !manual || affected.has(t.id))
        .map((t) => {
          const direct = selected.includes(t.id)
          const impact = affected.has(t.id)
          const cell = (
            <>
              <span className="rw-copy">
                <strong>
                  {t.id} · {t.title}
                </strong>
                <span>
                  {name(t.owner)} · {taskText[t.status]}
                  {t.criterionIndices?.length
                    ? ' · 标准 ' + criterionNumbers(t.criterionIndices)
                    : ''}
                  {impact && t.evidence ? ' · 证据将失效' : ''}
                </span>
              </span>
              {!impact && selected.length > 0 && <span className="rw-unaffected">不受影响</span>}
              {impact && (
                <span className={direct ? 'rw-direct' : 'rw-linked'}>
                  {!direct && <CornerDownRight size={14} aria-hidden />}
                  {direct ? '直接选择' : '下游'}
                </span>
              )}
            </>
          )
          return manual ? (
            <div key={t.id} className="rw-pick">
              {cell}
            </div>
          ) : (
            <label key={t.id} className="rw-pick">
              <input
                name="reopened"
                type="checkbox"
                value={t.id}
                checked={direct}
                onChange={(e) =>
                  set(e.target.checked ? [...chosen, t.id] : chosen.filter((id) => id !== t.id))
                }
              />
              {cell}
            </label>
          )
        })}
      {selected.length > 0 && (
        <p>受影响的 {affected.size} 项将回到待开始。原完成证据保留在审计记录中。</p>
      )}
    </div>
  )
}

function PriorProof({
  prior,
  revision,
  read,
}: {
  prior: ReworkImpact['prior'][number]
  revision: number
  read: Reader
}) {
  const [state, set] = useState<'closed' | 'loading' | 'error' | CompletionProof>('closed')
  if (!prior.evidenceSha256) return null
  const digest = <code>SHA-256 · {prior.evidenceSha256}</code>
  if (!prior.sequence)
    return (
      <details className="rw-proof">
        <summary>原证据仅有摘要</summary>
        {digest}
      </details>
    )
  const open = state !== 'closed'
  const load = async () => {
    set('loading')
    try {
      const result = await read(revision, prior.id)
      set(result.sequence === prior.sequence ? result : 'error')
    } catch {
      set('error')
    }
  }
  return (
    <div className="rw-proof">
      <button
        type="button"
        className="link"
        aria-expanded={open}
        aria-disabled={state === 'loading'}
        onClick={() => {
          if (state === 'loading') return
          if (state === 'closed' || state === 'error') void load()
          else set('closed')
        }}
      >
        {state === 'loading'
          ? '读取原证据'
          : state === 'error'
            ? '重试原证据'
            : open
              ? '收起原证据'
              : '查看原证据'}{' '}
        #{prior.sequence}
      </button>
      <div aria-live="polite">
        {state === 'error' ? (
          <p>原证据暂不可用，请重试或核对审计记录。</p>
        ) : (
          typeof state !== 'string' && (
            <>
              <p>
                {state.actor.name} · {when(state.at)} · 失效的完成证据
              </p>
              <p className="rw-text">{state.evidence}</p>
            </>
          )
        )}
        {open && state !== 'loading' && digest}
      </div>
    </div>
  )
}

type Entry = Decision | ManualRework
export function ReworkRecord({
  entry,
  tasks,
  members,
  read,
  openTask,
  review,
}: Plan & {
  entry: Entry
  read: Reader
  openTask?: (id: string) => void
  review?: () => void
}) {
  const decision = 'stage' in entry ? entry : undefined
  const { rework } = entry
  const ids = decision?.reopened ?? rework?.prior.map((t) => t.id) ?? []
  if (!ids.length) return null
  const name = owners(members)
  const current = new Map(tasks.map((t) => [t.id, t]))
  const prior = new Map(rework?.prior.map((t) => [t.id, t]))
  const done = ids.filter((id) => current.get(id)?.status === 'done').length
  const header = !decision
    ? '最近手动重开'
    : decision.stage === 'acceptance'
      ? '验收退回'
      : '代码评审退回'
  return (
    <div className={'rw-record' + (openTask ? ' rw-current' : '')}>
      {openTask && (
        <>
          <div className="rw-head">
            <RotateCcw size={15} aria-hidden />
            <strong>{header}</strong>
            <span>
              {entry.actor.name} · {when(entry.at)}
            </span>
            {decision && review && (
              <button type="button" className="link" onClick={review}>
                查看评审记录
              </button>
            )}
          </div>
          {decision && <p className="rw-text">{decision.reason}</p>}
          {decision?.acceptance && (
            <Standards {...decision.acceptance} revision={decision.revision} />
          )}
        </>
      )}
      <details open={!!openTask && ids.length <= 5}>
        <summary>
          重开任务 · {ids.length} 项{openTask && ' · 当前已完成 ' + done + ' 项'}
        </summary>
        {!rework && <p>旧记录仅保留影响范围，未记录直接选择。</p>}
        {ids.map((id) => {
          const t = current.get(id)
          const before = prior.get(id)
          const direct = rework?.selected.includes(id)
          return (
            <div className="rw-task" key={id}>
              <div className="rw-head">
                {rework && (
                  <span className={direct ? 'rw-direct' : 'rw-linked'}>
                    {direct ? '直接选择' : '下游'}
                  </span>
                )}
                {openTask && t ? (
                  <button type="button" className="link" onClick={() => openTask(id)}>
                    {id} · {t.title}
                  </button>
                ) : (
                  <strong>
                    {id}
                    {t && ' · ' + t.title}
                  </strong>
                )}
              </div>
              {openTask && t && (
                <span>
                  当前 · {name(t.owner)} ·{' '}
                  {readyTask({ tasks }, t) ? taskText[t.status] : '等待前置'}
                </span>
              )}
              {before && rework && (
                <>
                  <span>
                    重开前 · {name(before.owner)} · {taskText[before.status]}
                  </span>
                  <PriorProof
                    key={rework.revision}
                    prior={before}
                    revision={rework.revision}
                    read={read}
                  />
                </>
              )}
            </div>
          )
        })}
      </details>
    </div>
  )
}
