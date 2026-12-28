import { useState } from 'react'
import type { Session } from './host.ts'
import type { Apply } from './ui.tsx'

export function Retention({
  session,
  project,
  busy,
  apply,
  back,
  deleted,
}: {
  session: Session
  project: string
  busy: boolean
  apply: Apply
  back: () => void
  deleted: () => void
}) {
  const [title, type] = useState('')
  const { id, updatedAt, turnCount } = session
  return (
    <>
      <div className="retention-target">
        <strong>{session.title}</strong>
        <small>
          {project} · {turnCount} 轮
        </small>
      </div>
      <p>所有项目成员都将失去这条对话、消息、附件和审批记录。删除后无法撤销。</p>
      <small>保留旧版导入资料、备份及 SDK 的本机数据。</small>
      <label>
        输入完整对话名称
        <textarea
          rows={2}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          disabled={busy}
          value={title}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <div className="actions">
        <button data-initial-focus disabled={busy} onClick={back}>
          返回
        </button>
        <button
          className="danger"
          disabled={busy || !title || title !== session.title}
          onClick={() =>
            void apply({ type: 'session.delete', id, title, turnCount, updatedAt }, deleted)
          }
        >
          {busy ? '正在删除…' : '确认彻底删除'}
        </button>
      </div>
    </>
  )
}
