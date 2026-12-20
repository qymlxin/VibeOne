import { useState } from 'react'
import { Sheet } from './ui.tsx'
import { bytes, engineName, type Agent } from './host.ts'
import type { Drafts } from './composer.tsx'

export function quote(text: string) {
  return (
    text
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n') + '\n'
  )
}
export function Handoff({
  from,
  recipients,
  answer,
  drafts,
  done,
}: {
  from: Agent
  recipients: Agent[]
  answer: string
  drafts: Drafts
  done: (agent?: Agent) => void
}) {
  const [id, select] = useState(recipients[0]!.id)
  const [text, edit] = useState(
    '请评审以下方案并给出风险和建议。\n\n来自' + from.name + '的回复\n' + quote(answer),
  )
  const [problem, warn] = useState('')
  function append() {
    const target = recipients.find((a) => a.id === id)
    if (!drafts.insert || !target) return warn('请确认当前对话仍可发送。')
    try {
      drafts.insert(text, id)
      done(target)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <Sheet title="转交给会话成员" close={() => done()} error={problem}>
      <label>
        接收成员
        <select value={id} onChange={(e) => select(e.target.value)}>
          {recipients.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {engineName[a.engine]}
            </option>
          ))}
        </select>
      </label>
      <label>
        交接内容
        <textarea
          rows={7}
          value={text}
          onChange={(e) => {
            edit(e.target.value)
            warn('')
          }}
        />
      </label>
      <small>
        {bytes(text)} / 32000 字节 · 保留当前草稿，追加后仍可编辑。只有发送后接收成员才能看到。
      </small>
      <div className="actions">
        <button onClick={() => done()}>取消</button>
        <button className="primary" disabled={!text.trim() || bytes(text) > 32000} onClick={append}>
          添加到草稿
        </button>
      </div>
    </Sheet>
  )
}
