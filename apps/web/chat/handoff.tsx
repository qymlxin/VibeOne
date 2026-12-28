import { useRef, useState } from 'react'
import { Sheet } from './ui.tsx'
import { bytes, engineName, type Agent, type Turn } from './host.ts'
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

export function RestoreDraft({
  turn,
  member,
  drafts,
  done,
}: {
  turn: Turn
  member?: Agent
  drafts: Drafts
  done: (member?: Agent) => void
}) {
  const [text, edit] = useState(turn.text)
  const [problem, warn] = useState('')
  const confirmed = useRef(false)
  function append() {
    if (!member || member.id !== turn.agentId || !drafts.insert)
      return warn('原接收人不可用，请检查会话成员。')
    try {
      drafts.insert(text, member.id)
      confirmed.current = true
      done(member)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <Sheet
      title="恢复到草稿"
      close={() => done()}
      error={problem}
      focusAfter={() => confirmed.current && !!drafts.focus?.()}
    >
      {member ? (
        <>
          <strong>
            接收人 · {member.name} · {engineName[member.engine]}
          </strong>
          <label>
            核对正文
            <textarea
              rows={5}
              value={text}
              onChange={(e) => {
                edit(e.target.value)
                warn('')
              }}
            />
          </label>
          <small>
            {bytes(text)} / 32000 字节 ·
            保留现有草稿和附件，合并后只发给上述成员。原任务的图片、强度和多人指派需重新选择。不会自动发送。
          </small>
        </>
      ) : (
        <p role="alert">原接收人已离开对话。草稿未改变。</p>
      )}
      <div className="actions">
        <button onClick={() => done()}>取消</button>
        <button
          className="primary"
          disabled={!text.trim() || bytes(text) > 32000 || !member}
          onClick={append}
        >
          追加到草稿
        </button>
      </div>
    </Sheet>
  )
}
