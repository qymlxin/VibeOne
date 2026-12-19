import { useState } from 'react'
import { ChevronRight, ChevronDown, MessagesSquare, FileText, ExternalLink, X } from 'lucide-react'
import './draft-review.css'

export type Original = {
  id: string
  author: string
  origin: string
  channel: string
  when: string
  text: string
  url?: string
}
export type DraftPreview = {
  title: string
  description: string
  criteria: string[]
  questions: string[]
  receipt: { name: string; when: string; actor: string; request?: string; references?: number[][] }
}

export function ConversationBar({
  name,
  clear,
  collect,
  count,
  drafts,
}: {
  name?: string
  clear: () => void
  collect?: () => void
  count: number
  drafts?: () => void
}) {
  if (!name && !drafts) return null
  return (
    <div className="conversation-bar">
      {name && (
        <>
          <button
            type="button"
            className="conversation-pill"
            onClick={clear}
            aria-label={'清除会话筛选 · ' + name}
          >
            <MessagesSquare size={15} />
            <span>{name}</span>
            <X size={14} />
          </button>
          {collect && (
            <button type="button" className="link" disabled={!count} onClick={collect}>
              {count ? '选择本页 ' + count + ' 条' : '本页无可选消息'}
            </button>
          )}
        </>
      )}
      {drafts && (
        <button type="button" className="link draft-open" onClick={drafts}>
          <FileText size={14} />
          我的草稿
        </button>
      )}
    </div>
  )
}

function Source({ entry, index, remove }: { entry: Original; index: number; remove?: () => void }) {
  return (
    <li className="original-row">
      <span className="original-index">{index}</span>
      <div>
        <div className="original-label">
          <strong>
            {entry.channel} · {entry.author}
          </strong>
          <span>{entry.when}</span>
          {remove && (
            <button
              aria-label={'移除第 ' + index + ' 条'}
              type="button"
              className="icon"
              onClick={remove}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <small>{entry.origin}</small>
        <p dir="auto">{entry.text}</p>
        {entry.url && /^https:\/\//i.test(entry.url) && (
          <a href={entry.url} target="_blank" rel="noopener noreferrer">
            查看来源 <ExternalLink size={12} />
          </a>
        )}
      </div>
    </li>
  )
}
export function OriginalList({
  entries,
  remove,
}: {
  entries: Original[]
  remove?: (id: string) => void
}) {
  return (
    <ol className="original-list">
      {entries.map((entry, i) => (
        <Source
          key={entry.id}
          entry={entry}
          index={i + 1}
          remove={remove ? () => remove(entry.id) : undefined}
        />
      ))}
    </ol>
  )
}

export function DraftConsent({
  service,
  entries,
  tooLong,
  changed,
  checked,
  accept,
  locked = false,
}: {
  service: string
  entries: Original[]
  tooLong: boolean
  changed: boolean
  checked: boolean
  accept: (on: boolean) => void
  locked?: boolean
}) {
  return (
    <>
      <section className="draft-recipient">
        <span>整理服务</span>
        <strong>{service}</strong>
        <p>
          仅发送以下 {entries.length}{' '}
          条正文。正文可能含敏感信息，调用可能产生费用。发件人、会话和链接不会另行提交。
        </p>
      </section>
      {tooLong ? (
        <p className="error" role="alert">
          原文与分隔符合计超出 32000 字符。请返回已选列表，分批整理。
        </p>
      ) : changed ? (
        <p className="error" role="alert">
          整理服务已变更，请关闭后重新核对。
        </p>
      ) : null}
      <OriginalList entries={entries} />
      <label className="draft-consent">
        <input
          type="checkbox"
          checked={checked}
          disabled={tooLong || changed || locked}
          onChange={(e) => accept(e.target.checked)}
        />
        <span>我已核对接收方和正文，允许发送本次请求。</span>
      </label>
    </>
  )
}

export function DraftTrace({ request }: { request?: string }) {
  if (!request) return null
  return (
    <details className="draft-trace">
      <summary>
        <ChevronRight size={13} />
        企业请求编号
      </summary>
      <code
        tabIndex={0}
        onFocus={(event) => {
          const range = document.createRange()
          range.selectNodeContents(event.currentTarget)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
        }}
      >
        {request}
      </code>
    </details>
  )
}
export function DraftReadout({
  draft,
  entries,
  expanded = false,
}: {
  draft: DraftPreview
  entries: Original[]
  expanded?: boolean
}) {
  const [active, select] = useState<number>()
  const { receipt } = draft
  return (
    <details className="draft-readout" open={expanded || undefined}>
      <summary>
        <ChevronRight size={15} />
        <span>整理依据 · {entries.length} 条原文</span>
      </summary>
      <div className="draft-body">
        <small>
          {receipt.name} · {receipt.actor} · {receipt.when}
        </small>
        <DraftTrace request={receipt.request} />
        <p>以下是最初的建议，请逐条核实。修改后的标准以需求正文为准。</p>
        <strong>{draft.title}</strong>
        <p>{draft.description}</p>
        <h4>验收建议</h4>
        <ol className="draft-claims">
          {draft.criteria.map((claim, i) => {
            const refs = receipt.references?.[i],
              open = active === i
            return (
              <li key={i}>
                <p>{claim}</p>
                {refs && (
                  <>
                    <button
                      type="button"
                      aria-expanded={open}
                      className="link"
                      onClick={() => select(open ? undefined : i)}
                    >
                      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span>原文 {refs.join('、')}</span>
                    </button>
                    {open && (
                      <ol className="original-list">
                        {refs.map((n) => (
                          <Source key={n} entry={entries[n - 1]!} index={n} />
                        ))}
                      </ol>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ol>
        {draft.questions.length > 0 && (
          <>
            <h4>待确认问题</h4>
            <ul>
              {draft.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </>
        )}
        <details className="draft-originals">
          <summary>
            <ChevronRight size={15} />
            {receipt.references ? '查看全部原文' : '服务未逐条标注，查看原文'}
          </summary>
          <OriginalList entries={entries} />
        </details>
      </div>
    </details>
  )
}

export type ShelfItem = {
  version: number
  id: string
  title: string
  service: string
  request?: string
  at: string
  state: 'ready' | 'requested' | 'failed' | 'outdated' | 'uncertain'
  count: number
}
const stateLabels = {
  ready: '待核对',
  requested: '处理中',
  uncertain: '待核实',
  failed: '请求失败',
  outdated: '来源已更新',
}
export function DraftShelf({
  rows,
  select,
  drop,
  enabled = true,
  disabled,
}: {
  rows: ShelfItem[]
  select: (row: ShelfItem) => void
  drop: (row: ShelfItem) => void
  enabled?: boolean
  disabled: boolean
}) {
  const [pending, confirm] = useState<string>()
  if (!rows.length)
    return (
      <p className="draft-empty">
        暂无个人草稿。
        {enabled
          ? '选中待整理消息并确认发送后，可在这里继续核对。'
          : '当前未配置整理服务，仍可手动建单。'}
      </p>
    )
  return (
    <>
      <p className="draft-summary">
        仅显示本人未采用的记录。待核实的请求可能已经送达，请先和服务方确认，避免重复计费。
      </p>
      <ul className="draft-shelf">
        {rows.map((row) => (
          <li key={row.id}>
            <div>
              <strong>{row.title}</strong>
              <small>
                {row.service} · {row.count} 条 · {row.at}
              </small>
              <DraftTrace request={row.request} />
            </div>
            <div className="draft-actions">
              {pending === row.id ? (
                <>
                  <span>丢弃此草稿？原始收件会保留。</span>
                  <button
                    type="button"
                    className="link"
                    disabled={disabled}
                    onClick={() => confirm(undefined)}
                  >
                    保留
                  </button>
                  <button
                    type="button"
                    className="link draft-drop"
                    disabled={disabled}
                    onClick={() => drop(row)}
                  >
                    确认丢弃
                  </button>
                </>
              ) : (
                <>
                  <span>{stateLabels[row.state]}</span>
                  {row.state !== 'requested' && (
                    <button
                      type="button"
                      className="link"
                      disabled={disabled}
                      onClick={() => confirm(row.id)}
                    >
                      丢弃
                    </button>
                  )}
                  {row.state === 'ready' && (
                    <button
                      type="button"
                      className="outline small"
                      disabled={disabled}
                      onClick={() => select(row)}
                    >
                      继续核对
                    </button>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
