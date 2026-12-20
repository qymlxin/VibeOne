import {
  ChevronRight,
  MessageCircleQuestion,
  CheckCircle2,
  MinusCircle,
  Plus,
  RotateCcw,
} from 'lucide-react'
import {
  type Clarification,
  openQuestions,
  unresolved,
  clarifyingMax,
} from '../../../packages/contracts/clarifications.ts'
import { ReplyReference } from './replies-view.tsx'
import './clarify.css'

const status = { answered: '已答复', excluded: '本期不做', reopened: '重新打开' }
const time = (at: string) =>
  new Date(at).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

export function QuestionField({ initial, kept = 0 }: { initial?: string[]; kept?: number }) {
  const available = clarifyingMax - kept
  if (!available) return <p>已有 {kept} 条澄清问题，请在概览中逐项处理。</p>
  return (
    <details className="ask-field" open={!!initial?.length}>
      <summary>
        新增澄清问题{initial?.length ? ' · ' + initial.length + ' 条建议' : '（选填）'}
      </summary>
      <p>可改写或删去建议。每行一条，最多再加 {available} 条。保存后需要逐项答复或说明范围。</p>
      <label>
        本次新增的问题
        <textarea
          rows={3}
          name="questions"
          placeholder="例如，跨时区按哪一个日期统计？"
          defaultValue={initial?.map((s) => s.replace(/[\r\n]+/g, ' ')).join('\n')}
        />
      </label>
    </details>
  )
}

export function Clarifications({
  items,
  onAdd,
  onView,
}: {
  items: Clarification[]
  onAdd?: () => void
  onView: (q: Clarification) => void
}) {
  const count = openQuestions(items).length
  if (!onAdd && !items.length) return null
  return (
    <section className="clarification-set">
      <div className="section-title">
        <h3>
          业务澄清{' '}
          {items.length > 0 && (
            <small>{count ? count + ' 项待确认' : '已处理 ' + items.length + ' 项'}</small>
          )}
        </h3>
        {onAdd && items.length < clarifyingMax && (
          <button className="link" onClick={onAdd} type="button">
            <Plus size={14} />
            补充问题
          </button>
        )}
      </div>
      {!items.length && <p>暂无待确认问题，可以直接确认需求。</p>}
      {items.map((q) => {
        const decision = q.decisions.at(-1),
          open = unresolved(q)
        const Icon = open
          ? MessageCircleQuestion
          : decision?.outcome === 'answered'
            ? CheckCircle2
            : MinusCircle
        return (
          <button
            key={q.id}
            type="button"
            className={'clarification-row ' + (open ? 'pending' : decision?.outcome)}
            onClick={() => onView(q)}
          >
            <Icon aria-hidden size={16} />
            <span>
              <span className="clarification-flag">
                {q.id} · {open ? '待确认' : status[decision!.outcome]}
              </span>
              <span className="clarification-ask">{q.question}</span>
              {decision && (
                <small>
                  {open ? '重开原因 · ' : ''}
                  {decision.note}
                </small>
              )}
            </span>
            <ChevronRight size={15} aria-hidden />
          </button>
        )
      })}
    </section>
  )
}

export function QuestionInput() {
  return (
    <label>
      澄清问题
      <textarea
        name="question"
        rows={3}
        required
        maxLength={480}
        placeholder="哪个业务边界还需要确认？"
      />
    </label>
  )
}
export function QuestionHistory({ q }: { q: Clarification }) {
  return (
    <div className="question-review">
      <strong>{q.question}</strong>
      <small>
        {q.actor.name} 记录 · {time(q.at)}
      </small>
      {q.decisions.map((d, i) => (
        <div className="clarification-log" key={i}>
          <small>
            {status[d.outcome]} · {d.actor.name} · {time(d.at)}
            {d.reply && (
              <>
                {' '}
                · <ReplyReference id={d.reply.id} />
              </>
            )}
          </small>
          <p>{d.note}</p>
        </div>
      ))}
    </div>
  )
}

export function AnswerInput({ q }: { q: Clarification }) {
  const open = unresolved(q)
  return (
    <>
      <QuestionHistory q={q} />
      {open ? (
        <label>
          处理结论
          <select name="outcome">
            <option value="answered">已答复</option>
            <option value="excluded">本期不做</option>
          </select>
        </label>
      ) : (
        <>
          <input type="hidden" name="outcome" value="reopened" />
          <p className="reopen-hint">
            <RotateCcw size={14} />
            重新打开后，需要再次处理才能确认需求。
          </p>
        </>
      )}
      <label>
        {open ? '业务答复或排除原因' : '重新打开的原因'}
        <textarea
          rows={4}
          required
          maxLength={1200}
          name="note"
          placeholder={open ? '写清业务规则、依据或范围边界' : '哪些条件发生了变化？'}
        />
      </label>
    </>
  )
}
