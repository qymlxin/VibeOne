import { useLayoutEffect, useRef } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { QuestionChoice as Choice } from '../../../packages/contracts/feishu-questions.ts'
export function QuestionPreview({
  destination,
  value,
  consent,
  agree,
}: {
  destination: string
  value: Choice
  consent: boolean
  agree: (on: boolean) => void
}) {
  const region = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    region.current?.scrollIntoView({ block: 'nearest' })
  }, [value.message, destination])
  return (
    <div className="fq-preview" ref={region}>
      <div className="feedback-preview">
        <strong>
          <ShieldCheck size={15} aria-hidden />
          对外全文
        </strong>
        <p>{value.message}</p>
      </div>
      <p className="feedback-help fq-scope fq-target">
        <strong>接收方</strong> <bdi>{destination}</bdi>
      </p>
      <PublicScope />

      {value.canSend && (
        <label className="feedback-check">
          <input type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
          我已确认该问法可公开，并核对接收方和对外全文
        </label>
      )}
    </div>
  )
}
function PublicScope() {
  return (
    <p className="feedback-help fq-scope">
      原会话成员可见「对外全文」。仅原发送人的直接回复可提示题号，仍需人工核对。
    </p>
  )
}
