import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  MessageSquareQuote,
  RefreshCw,
  X,
} from 'lucide-react'
import { type Agent, type Host, type Session, statuses } from './host.ts'
import { quote } from './handoff.tsx'
import { Sheet } from './ui.tsx'
import './reference.css'

export function Reference({
  host,
  project,
  session,
  agents,
  overlay,
  close,
  open,
  insert,
  busy,
}: {
  host: Host
  project: string
  session: Session
  agents: Agent[]
  overlay: boolean
  close: () => void
  open: () => void
  insert?: (text: string) => void
  busy: boolean
}) {
  const [before, page] = useState<number>()
  const [error, warn] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const handle = useRef<HTMLButtonElement>(null)
  const query = useQuery({
    queryKey: ['reference', project, session.id, before],
    queryFn: ({ signal }) => host.history(project, session.id, before, signal),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  })
  const data = query.data
  const first = data?.turns[0]?.seq ?? 0,
    last = data?.turns.at(-1)?.seq ?? 0,
    count = Math.max(session.turnCount, data?.session.turnCount ?? 0)
  useLayoutEffect(() => {
    if (!overlay) handle.current?.focus({ preventScroll: true })
  }, [overlay])
  useLayoutEffect(() => {
    const el = list.current
    if (el) el.scrollTop = before ? 0 : el.scrollHeight
  }, [before, data, overlay])
  function go(next?: number) {
    warn('')
    if (next === before) void query.refetch()
    else page(next)
  }
  function message(text: string, user: boolean) {
    return (
      <>
        <p className={user ? 'ref-input' : ''}>{text}</p>
        {insert && text.trim() && (
          <button
            className="ref-insert"
            disabled={busy}
            onClick={() => {
              try {
                insert(quote(text))
                warn('')
              } catch (e) {
                warn(e instanceof Error ? e.message : '无法加入草稿。')
              }
            }}
          >
            <MessageSquareQuote />
            引用到主草稿
          </button>
        )}
      </>
    )
  }
  const body = (
    <section
      aria-label="对照阅读"
      id="vo-reference"
      className="reference-reader"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !overlay) close()
      }}
    >
      {!overlay && (
        <div className="row between">
          <small>对照 · 只读</small>
          <button className="icon" ref={handle} aria-label="关闭对照" onClick={close}>
            <X />
          </button>
        </div>
      )}
      <div className="row">
        <strong className="grow cut" title={session.title}>
          {session.title}
        </strong>
        <button disabled={busy} onClick={open}>
          切换到此对话
          <ArrowUpRight />
        </button>
      </div>
      {query.isError ? (
        <p role="alert">
          对照读取失败。<button onClick={() => void query.refetch()}>重试读取</button>
        </p>
      ) : !data ? (
        <small role="status">正在读取对照…</small>
      ) : data.session.archived ? (
        <small role="status">对话已归档。</small>
      ) : (
        <>
          <div className="ref-pages row">
            <button
              className="icon"
              aria-label="对照上一页"
              disabled={!data.hasMore || !first}
              onClick={() => go(first)}
            >
              <ChevronLeft />
            </button>
            <small role="status">{last ? first + '–' + last + ' / ' + count : '暂无消息'}</small>
            <button
              className="icon"
              aria-label="对照下一页"
              disabled={!last || last >= count}
              onClick={() => go(last + 41)}
            >
              <ChevronRight />
            </button>
            <button disabled={query.isFetching} onClick={() => go()}>
              <RefreshCw />
              最新
            </button>
          </div>
          {error && (
            <small className="error" role="alert">
              {error}
            </small>
          )}
          <div tabIndex={0} ref={list} className="ref-list" aria-label="对照内容" role="group">
            {data.turns.map((t) => (
              <div key={t.id} className="ref-turn">
                <small>
                  #{t.seq} · {t.author}
                </small>
                {message(t.text, true)}
                <small>
                  {agents.find((a) => a.id === t.agentId)?.name ?? '成员'} · {statuses[t.status]}
                </small>
                {t.answer && message(t.answer, false)}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
  return overlay ? (
    <Sheet title="对照 · 只读" close={close}>
      {body}
    </Sheet>
  ) : (
    body
  )
}
