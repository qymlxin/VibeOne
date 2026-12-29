import { useState } from 'react'
import { ArrowLeft, Download } from 'lucide-react'
import { bytes } from '../host.ts'
import { hasHidden } from '../visible-text.ts'
import { brief, draft, handoff, prompts, type Entry } from './model.ts'

type Action = keyof typeof prompts
type Props = {
  project: string
  entry: Entry
  insert?: (text: string) => void
  back: () => void
  edited: (value: boolean) => void
}

function download(json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'vibeone-requirement.json'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Drafts and reviewed exports are separate from saved records. Only a deliberate
// click can put this text in an editable conversation or produce a local file.
export function Share({ project, entry, insert, back, edited }: Props) {
  const card = entry.card
  const [action, choose] = useState<Action>('梳理需求')
  const [custom, update] = useState<Partial<Record<Action, string>>>({})
  const [file, prepare] = useState('')
  const original = insert ? draft(card, action) : brief(card)
  const value = custom[action] ?? original
  const invalid =
    !value.trim() ||
    hasHidden(value) ||
    /[\ud800-\udfff]/u.test(value) ||
    (insert ? bytes(value) > 32000 : value.length > 24000)
  return (
    <div className="req-share">
      <button onClick={back}>
        <ArrowLeft />
        返回需求
      </button>
      <h3>{insert ? '起草对话' : '交接到收件箱'}</h3>
      {insert ? (
        <label>
          协作目的
          <select value={action} onChange={(e) => choose(e.target.value as Action)}>
            {Object.keys(prompts).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      ) : (
        <p>来源项目 {project}。只保留下游可以接收的文字。生成文件后，由你决定是否交给交付工具。</p>
      )}
      <label>
        {insert ? '核对对话草稿' : '核对交接内容'}
        <textarea
          autoFocus
          rows={10}
          value={value}
          onChange={(e) => {
            const next = { ...custom, [action]: e.target.value }
            update(next)
            edited(
              (Object.keys(next) as Action[]).some(
                (k) => next[k] !== (insert ? draft(card, k) : original),
              ),
            )
            prepare('')
          }}
        />
      </label>
      <small className={invalid ? 'danger' : ''}>
        {insert ? bytes(value) + ' / 32,000 字节' : value.length + ' / 24,000 字符'}
        {invalid ? ' · 请检查长度、空白或隐藏字符。' : ' · 请移除敏感内容。'}
      </small>
      {insert ? (
        <>
          <p>选择对话成员并确认创建后，还可以继续编辑。只有点击发送才会交给智能体。</p>
          <button className="primary" disabled={invalid} onClick={() => insert(value)}>
            选择对话成员
          </button>
        </>
      ) : (
        <>
          <button
            className="primary"
            disabled={invalid || !!file}
            onClick={() => {
              // An untouched saved revision produces the same ID when exported again.
              prepare(
                handoff(project, value === original ? entry.revision : crypto.randomUUID(), value),
              )
            }}
          >
            生成交接文件
          </button>
          {!!file && (
            <>
              <label>
                CloudEvents JSON
                <textarea
                  autoFocus
                  aria-label="需求交接文件"
                  readOnly
                  value={file}
                  rows={6}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              {!window.vibeonePanel && (
                <button className="req-outline" onClick={() => download(file)}>
                  <Download />
                  下载 JSON
                </button>
              )}
              <p>
                可复制 JSON 到文件。用 chat-intake
                预演，核对摘要后再确认收件。重试请复用同一份文件。
              </p>
            </>
          )}
        </>
      )}
    </div>
  )
}
