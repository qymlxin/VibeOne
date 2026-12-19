import { useState } from 'react'
import {
  CheckCircle2,
  CircleDot,
  CornerDownRight,
  ListChecks,
  Plus,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import './review-threads.css'

export type ReviewAction = 'reply' | 'resolve' | 'reopen'
export type Finding = {
  id: string
  stage: 'review' | 'codeReview'
  submittedRevision: number
  designRevision: number
  revision: number
  actor: { id: string; name: string }
  at: string
  anchor: string
  label: string
  note: string
  events: {
    action: ReviewAction
    actor: { id: string; name: string }
    at: string
    revision: number
    submittedRevision: number
    note: string
  }[]
}
export const findingLimit = 24
export const findingHistoryLimit = 16
export const findingOpen = (f: Finding) => f.events.at(-1)?.action !== 'resolve'

export const findingLabels = {
  open: ['提出评审问题', '记录问题', '需要核对什么', '写明当前表现、预期结果和复验方法'],
  reply: ['回复评审问题', '记录回复', '回复内容', '说明复现步骤或本次修改'],
  resolve: ['核对并解决', '确认解决', '解决依据', '记录实测结果、核对位置或采纳理由'],
  reopen: ['重新打开问题', '确认重开', '重开原因', '说明仍有哪些情况未覆盖'],
} as const
const eventText = { reply: '回复', resolve: '解决', reopen: '重开' }
const format = (at: string) =>
  new Date(at).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

export type FindingMode = { action: 'open' } | { action: ReviewAction; finding: Finding }

export function ReviewFields({
  mode,
  targets,
  submitted,
}: {
  mode: FindingMode
  targets: { value: string; label: string }[]
  submitted: number
}) {
  const labels = findingLabels[mode.action]
  const [target, choose] = useState('')
  const selected = targets.find((t) => t.value === target)?.label
  return (
    <>
      {mode.action === 'open' ? (
        <label>
          问题位置
          <select
            name="anchor"
            required
            value={target}
            onChange={(e) => choose(e.target.value)}
            aria-label="问题位置"
          >
            <option value="" disabled>
              请选择本次送审内容
            </option>
            {targets.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {selected && selected.length > 12 && (
            <span className="finding-selection">{selected}</span>
          )}
        </label>
      ) : (
        <div className="finding-quote">
          <strong>
            {mode.finding.id} · {mode.finding.label}
          </strong>
          <p>{mode.finding.note}</p>
        </div>
      )}
      <label>
        {labels[2]}
        <textarea name="note" required rows={4} placeholder={labels[3]} maxLength={600} />
      </label>
      <p className="muted">
        记录到本次送审 #{submitted}。
        {mode.action === 'open' || mode.action === 'reopen'
          ? '问题解决前无法通过评审。'
          : mode.action === 'resolve'
            ? '解决后仍需单独提交评审结论。'
            : '回复不会自动解决问题。'}
      </p>
    </>
  )
}

export function ReviewWarning({ count, view }: { count: number; view: () => void }) {
  return (
    <div role="status" className="finding-warning">
      <CircleDot size={16} />
      <span>还有 {count} 项评审问题待核对。可以退回修改，全部解决后才能通过。</span>
      <button type="button" className="link" onClick={view}>
        查看问题
      </button>
    </div>
  )
}

type BoardProps = {
  items: Finding[]
  canAdd?: boolean
  canReview?: boolean
  canReply?: boolean
  reason?: string
  edit: (mode: FindingMode) => void
  assist?: (f: Finding) => void
  jump?: (n: number) => void
  current: number
}
function Entry({ finding: f, board }: { finding: Finding; board: BoardProps }) {
  const active = findingOpen(f)
  const history = f.events
  const full = history.length >= findingHistoryLimit - 1
  const last = history.at(-1)
  const newer = last && last.submittedRevision !== f.submittedRevision
  const { canReview, canReply, assist, jump, current, edit } = board
  const action = (action: ReviewAction) => () => edit({ action, finding: f })
  return (
    <article className="finding" aria-label={'评审问题 ' + f.id}>
      <header>
        <span className={active ? 'finding-pending' : 'finding-resolved'}>
          {active ? <CircleDot size={14} /> : <CheckCircle2 size={14} />}
          {active ? '待核对' : '已解决'}
        </span>
        <strong>{f.label}</strong>
        <code>{f.id}</code>
      </header>
      <p className="finding-note">{f.note}</p>
      <div className="finding-meta">
        <span>{f.actor.name}</span>
        <time dateTime={f.at}>{format(f.at)}</time>
        <span>
          {f.stage === 'review' ? '方案' : '代码评审 · 方案'} v{f.designRevision} · 送审 #
          {f.submittedRevision}
        </span>
        {jump && current !== f.designRevision && (
          <button type="button" className="link" onClick={() => jump(f.designRevision)}>
            查看 v{f.designRevision}
          </button>
        )}
      </div>
      {last && (
        <details className="finding-history">
          <summary>
            {history.length} 条跟进 · {last.actor.name} {eventText[last.action]}
            {newer ? ' · 送审 #' + last.submittedRevision : ''}
          </summary>
          {history.map((e) => (
            <div key={e.revision}>
              <div className="finding-meta">
                <CornerDownRight size={13} />
                <strong>
                  {e.actor.name} · {eventText[e.action]}
                </strong>
                <time dateTime={e.at}>{format(e.at)}</time>
                <span>送审 #{e.submittedRevision}</span>
              </div>
              <p>{e.note}</p>
            </div>
          ))}
        </details>
      )}
      {active
        ? (canReply || canReview || assist) && (
            <div className="finding-actions">
              {canReply && !full && (
                <button
                  type="button"
                  className="link"
                  onClick={action('reply')}
                  aria-label={'回复 ' + f.id}
                >
                  回复
                </button>
              )}
              {assist && (
                <button
                  type="button"
                  className="link"
                  aria-label={'用 AI 分析 ' + f.id}
                  onClick={() => assist(f)}
                >
                  <Sparkles size={14} />用 AI 分析
                </button>
              )}
              {canReview && (
                <button
                  type="button"
                  className="outline small"
                  aria-label={'核对并解决 ' + f.id}
                  onClick={action('resolve')}
                >
                  <ListChecks size={14} />
                  核对并解决
                </button>
              )}
              {full && <small>已到跟进上限，仍可记录解决依据。</small>}
            </div>
          )
        : canReview &&
          !full && (
            <div className="finding-actions">
              <button
                type="button"
                className="link"
                aria-label={'重开 ' + f.id}
                onClick={action('reopen')}
              >
                <RotateCcw size={13} />
                重开
              </button>
            </div>
          )}
    </article>
  )
}

export function ReviewBoard(board: BoardProps) {
  const { items, reason, canAdd, edit } = board
  const pending = items.filter(findingOpen)
  const closed = items.filter((f) => !findingOpen(f))
  return (
    <section className="finding-board" aria-labelledby="finding-heading" tabIndex={-1}>
      <div className="section-title">
        <h3 id="finding-heading">
          评审问题
          {items.length > 0 && (
            <small>{pending.length ? pending.length + ' 项待核对' : '已全部解决'}</small>
          )}
        </h3>
        {canAdd && (
          <button type="button" className="link" onClick={() => edit({ action: 'open' })}>
            <Plus size={15} />
            提出问题
          </button>
        )}
      </div>
      {(reason || !items.length) && (
        <p className="finding-help">
          {reason || '本轮还没有问题。需要修改时，选择具体页面、任务或评审内容。'}
        </p>
      )}
      {pending.map((f) => (
        <Entry key={f.id} finding={f} board={board} />
      ))}
      {!!closed.length && (
        <details className="finding-archive">
          <summary>已解决 · {closed.length}</summary>
          {closed.map((f) => (
            <Entry key={f.id} finding={f} board={board} />
          ))}
        </details>
      )}
    </section>
  )
}
