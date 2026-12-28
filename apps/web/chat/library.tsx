import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Files, MessagesSquare } from 'lucide-react'
import { bytes, match, type Host, type Session } from './host.ts'
import { date } from './ui.tsx'
import './library.css'

type Document = {
  id: string
  title: string
  kind: 'group' | 'conversation'
  updated: number
  count: number
}
type Entry = {
  seq: number
  kind: 'user' | 'agent' | 'artifact' | 'attachment'
  timestamp: number
  sender: string
  senderIndex: number
  text: string
  bytes: number
}
type Page<T> = { items: T[]; more: boolean }
type Access = { host: Host; pid: string; user: string }
type Actions = { session?: Session; insert: (text: string) => void; fork: (text: string) => void }
const tags = { user: '用户', agent: '成员', artifact: '资料', attachment: '附件信息' }
function Paging({
  offset,
  more,
  size,
  go,
}: {
  offset: number
  more: boolean
  size: number
  go: (offset: number) => void
}) {
  if (!more && !offset) return null
  return (
    <div className="row between">
      <button disabled={!offset} onClick={() => go(offset - size)}>
        <ChevronLeft />
        上一页
      </button>
      <small>第 {1 + offset / size} 页</small>
      <button disabled={!more} onClick={() => go(offset + size)}>
        下一页
        <ChevronRight />
      </button>
    </div>
  )
}

function TranscriptReader({
  host,
  pid,
  user,
  doc,
  back,
  session,
  insert,
  fork,
}: Access &
  Actions & {
    doc: Document
    back: () => void
  }) {
  // A background refresh must never move a quotation to another conversation.
  const [target] = useState(session?.id)
  const [offset, go] = useState(0)
  const [excerpt, review] = useState<string>()
  const [error, warn] = useState('')
  const history = useQuery({
    queryKey: ['archive', pid, user, doc.id, offset],
    queryFn: ({ signal }) =>
      host.resource<Page<Entry>>(pid, 'archive', doc.id + '.' + offset, signal),
    gcTime: 0,
  })
  if (excerpt !== undefined) {
    const length = bytes(excerpt)
    const valid = !!excerpt.trim() && length <= 32000 && !excerpt.includes('\0')
    return (
      <>
        <div className="row between">
          <strong>核对引用</strong>
          <button
            onClick={() => {
              review(undefined)
              warn('')
            }}
          >
            返回原文
          </button>
        </div>
        <small>资料来自旧版备份。请移除敏感信息和不希望执行的指令。</small>
        <textarea
          aria-label="引用内容"
          rows={9}
          autoFocus
          value={excerpt}
          onChange={(e) => {
            review(e.target.value)
            warn('')
          }}
        />
        <small>
          {length.toLocaleString('zh-CN')} / 32,000 字节 · 只填入草稿。新对话需要重新选择成员。
        </small>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="actions wrap">
          {session && target === session.id && (
            <button
              disabled={!valid}
              title={session.title}
              onClick={() => {
                try {
                  insert(excerpt)
                } catch (e) {
                  warn(e instanceof Error ? e.message : '无法加入当前草稿')
                }
              }}
            >
              加入当前草稿
            </button>
          )}
          <button className="primary" disabled={!valid} onClick={() => fork(excerpt)}>
            新建对话并引用
          </button>
        </div>
      </>
    )
  }
  return (
    <>
      <div className="row between">
        <strong className="cut">{doc.title}</strong>
        <button onClick={back}>
          <ChevronLeft />
          返回目录
        </button>
      </div>
      <small>
        {doc.kind === 'group' ? '历史群聊' : '旧版对话'} · 只读 · 共 {doc.count} 条 · 原身份未经核验
      </small>
      {history.isPending ? (
        <p role="status">正在读取原文…</p>
      ) : history.isError ? (
        <p role="alert">
          无法读取这份资料。<button onClick={() => void history.refetch()}>重试</button>
        </p>
      ) : (
        <>
          <div key={offset} className="vo-reader" tabIndex={0} aria-label="历史原文">
            {history.data.items.map((entry) => (
              <article key={entry.seq}>
                <div className="row between wrap">
                  <small>
                    #{entry.seq} · {tags[entry.kind]}{' '}
                    {entry.senderIndex > 0 ? entry.senderIndex : ''} · {date(entry.timestamp)}
                  </small>
                  {entry.text && (
                    <button
                      onClick={() =>
                        review(
                          '引用自「' +
                            doc.title +
                            '」#' +
                            entry.seq +
                            ' · ' +
                            entry.sender +
                            '（旧版资料，仅供参考）\n' +
                            entry.text,
                        )
                      }
                    >
                      选取原文
                    </button>
                  )}
                </div>
                <strong dir="auto">{entry.sender}</strong>
                {entry.kind === 'attachment' ? (
                  <small> · {entry.bytes} 字节 · 仅保留标签</small>
                ) : (
                  <p dir="auto">{entry.text}</p>
                )}
              </article>
            ))}
          </div>
          <Paging offset={offset} size={12} more={history.data.more} go={go} />
        </>
      )}
    </>
  )
}
export function Library(props: Access & Actions) {
  const { host, pid, user } = props
  const [doc, show] = useState<Document>()
  const [offset, go] = useState(0)
  const [filter, search] = useState('')
  const list = useQuery({
    queryKey: ['library', pid, user, offset],
    queryFn: ({ signal }) => host.resource<Page<Document>>(pid, 'library', String(offset), signal),
    enabled: !doc,
    gcTime: 0,
  })
  if (doc) return <TranscriptReader {...props} doc={doc} back={() => show(undefined)} />
  if (list.isError)
    return (
      <p role="alert">
        此资料库仅供个人项目的唯一管理员使用。
        <button onClick={() => void list.refetch()}>重试</button>
      </p>
    )
  if (!list.data) return <p role="status">正在读取目录…</p>
  if (!list.data.items.length && !offset)
    return (
      <>
        <strong>还没有导入资料</strong>
        <small>
          使用本机历史导入工具的 archive-desktop
          命令，从旧版备份中选取对话或群聊。原始资料保留在备份中。
        </small>
        <button onClick={() => void list.refetch()}>刷新目录</button>
      </>
    )
  const items = list.data.items.filter((d) => match(d.title, filter))
  return (
    <>
      <input
        aria-label="筛选本页资料"
        placeholder="筛选本页资料"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      {!items.length && <small>本页没有匹配的记录</small>}
      {items.map((d) => (
        <button key={d.id} onClick={() => show(d)}>
          {d.kind === 'group' ? <MessagesSquare /> : <Files />}
          <span className="cut grow">{d.title}</span>
          <small>{d.count} 条</small>
          <ChevronRight />
        </button>
      ))}
      <Paging
        size={32}
        offset={offset}
        more={list.data.more}
        go={(x) => {
          search('')
          go(x)
        }}
      />
    </>
  )
}
