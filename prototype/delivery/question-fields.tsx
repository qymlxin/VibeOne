import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LockKeyhole, CornerDownRight, ShieldCheck } from 'lucide-react'
import './question-fields.css'

type Choice = {
  questionId: string
  template: string
  title: string
  message: string
  review: string
  state?: string
  canSend: boolean
}
type Menu = { source: string; questions: { id: string; question: string; options: Choice[] }[] }
export function QuestionFields({
  source,
  load,
  select,
}: {
  source: string
  load: (source: string) => Promise<Menu>
  select: (value?: Choice) => void
}) {
  const fetchMenu = useRef(load)
  fetchMenu.current = load
  const [retry, refresh] = useState(0)
  const [data, set] = useState<Menu>()
  const [error, fail] = useState(false)
  const [id, choose] = useState('')
  const [kind, pick] = useState('')
  const question = data?.questions.find((q) => q.id === id)
  useEffect(() => {
    let current = true
    set(undefined)
    fail(false)
    fetchMenu
      .current(source)
      .then((menu) => {
        if (!current) return
        if (menu.source === source) set(menu)
        else fail(true)
      })
      .catch(() => {
        if (current) fail(true)
      })
    return () => {
      current = false
    }
  }, [source, retry])
  if (error)
    return (
      <div className="fq-retry">
        <p role="alert">暂时无法读取澄清题，请核对当前权限和需求状态。</p>
        <button type="button" className="outline small" onClick={() => refresh(retry + 1)}>
          重新读取问题
        </button>
      </div>
    )
  if (!data) return <p role="status">正在核对未解决的澄清题…</p>
  if (!data.questions.length) return <p role="status">暂无开放问题。请先在需求概览添加澄清题。</p>
  return (
    <div className="fq-fields">
      <label>
        内部澄清题
        <select
          aria-label="内部澄清题"
          value={id}
          onChange={(event) => {
            select()
            choose(event.target.value)
            pick('')
          }}
        >
          <option value="">请选择待澄清问题</option>
          {data.questions.map((q) => (
            <option key={q.id} value={q.id}>
              {q.id} · {q.question}
            </option>
          ))}
        </select>
      </label>
      {question && (
        <>
          <div className="fq-private">
            <strong>
              <LockKeyhole size={13} aria-hidden />
              题文仅供内部核对
            </strong>
            <p dir="auto">{question.question}</p>
          </div>
          <label>
            对外问法
            <select
              aria-label="对外问法"
              value={kind}
              onChange={(event) => {
                const next = event.target.value
                pick(next)
                select(question.options.find((o) => o.template === next))
              }}
            >
              <option value="">请选择固定问法</option>
              {question.options.map((o) => (
                <option key={o.template} value={o.template}>
                  {o.title}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </div>
  )
}

export function QuestionPreview({
  value,
  consent,
  agree,
}: {
  value: Choice
  consent: boolean
  agree: (on: boolean) => void
}) {
  const region = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    region.current?.scrollIntoView({ block: 'nearest' })
  }, [value.message])
  return (
    <div className="fq-preview" ref={region}>
      <div className="feedback-preview">
        <strong>
          <ShieldCheck size={15} aria-hidden />
          对外全文
        </strong>
        <p>{value.message}</p>
      </div>
      <PublicScope />

      {value.canSend && (
        <label className="feedback-check">
          <input
            type="checkbox"
            checked={consent}

            onChange={(e) => agree(e.target.checked)}
          />
          我已确认该问法可公开，并核对接收方和对外全文
        </label>
      )}
    </div>
  )
}
function PublicScope() {
  return (
    <p className="feedback-help fq-scope">
      原会话成员可以看到上方全文。仅原发送人的直接回复可提示题号，仍需人工核对。
    </p>
  )
}
export function DirectQuestion({
  question,
}: {
  question: { questionId: string; title: string; message: string }
}) {
  return (
    <section aria-label="被直接回复的追问" className="fq-direct">
      <strong>
        <CornerDownRight size={15} aria-hidden />
        直接回复 {question.questionId} · {question.title}
      </strong>
      <p>{question.message}</p>
      <small>题号仅供核对，请手动选择要处理的问题。</small>
    </section>
  )
}

export function QuestionStatus({ direct }: { direct?: boolean }) {
  return direct === undefined ? null : (
    <small>{direct ? '已留存直接回复凭据。' : '缺少直接回复凭据，后续回复需人工比对。'}</small>
  )
}
