import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, History } from 'lucide-react'
import { HostError, type Host, type LookupHit, type LookupResult } from './host.ts'
import { date } from './ui.tsx'
import './lookup.css'

type Props = {
  host: Host
  project: string
  query: string
  locate: (sessionId: string, seq: number) => void
}

const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())

function Excerpt({ hit, query }: { hit: LookupHit; query: string }) {
  const text = hit.snippet
  const start = fold(text).indexOf(fold(query))
  if (start < 0) return text
  const end = start + query.length
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

export function Lookup(props: Props) {
  const query = props.query.trim()
  if (!query) return null
  if (Array.from(query).length > 80 || /\p{Cc}/u.test(query))
    return <small role="status">查找历史消息可输入 1 到 80 个字符，不能包含控制字符。</small>
  return <LookupPages key={props.project + '\0' + query} {...props} query={query} />
}

function LookupPages({ host, project, query, locate }: Props) {
  const current = useRef<AbortController | null>(null)
  const action = useRef<HTMLButtonElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const [phase, setPhase] = useState<'idle' | 'running' | 'stopped' | 'done' | 'failed'>('idle')
  const [error, setError] = useState('')
  const [page, show] = useState<LookupResult>()
  const [previous, remember] = useState<LookupResult>()
  const busy = phase === 'running'
  const count = page?.items.length ?? 0
  const progress = page ? '已检查 ' + page.scanned.toLocaleString('zh-CN') + ' 轮' : ''

  useEffect(() => () => current.current?.abort(), [])
  useLayoutEffect(() => {
    if (phase === 'done' && document.activeElement === action.current) first.current?.focus()
  }, [phase, page])

  async function search(fromStart: boolean) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    action.current?.focus()
    setError('')
    setPhase('running')
    // Keep a single page of excerpts for Back. Empty windows still advance
    // the checkpoint so cancellation and retry can resume at the next row.
    if (fromStart) remember(undefined)
    else if (page?.items.length) remember(page)
    let checkpoint = fromStart ? undefined : page
    show(checkpoint && { ...checkpoint, items: [] })
    try {
      for (let i = 0; i < 8; i++) {
        const result = await host.lookup(project, query, checkpoint?.before, controller.signal)
        if (controller.signal.aborted) return
        checkpoint = { ...result, scanned: (checkpoint?.scanned ?? 0) + result.scanned }
        show(checkpoint)
        if (result.items.length || !result.before) break
      }
      setPhase('done')
    } catch (err) {
      if (controller.signal.aborted) return
      if (err instanceof HostError && [401, 403, 404].includes(err.status)) {
        show(undefined)
        remember(undefined)
      }
      setError(err instanceof HostError ? err.message : '连接中断，请重试。')
      setPhase('failed')
    } finally {
      if (current.current === controller) current.current = null
    }
  }

  function toggle() {
    if (!busy) {
      void search(phase === 'idle' || phase === 'done')
      return
    }
    current.current?.abort()
    current.current = null
    setPhase('stopped')
  }

  const status = busy
    ? '正在查找'
    : phase === 'stopped'
      ? '已停止'
      : phase === 'failed'
        ? '查找中断'
        : count
          ? '本页 ' + count + ' 条'
          : page?.before
            ? '本轮没有匹配项，还可继续'
            : previous
              ? '没有更多匹配项'
              : '未找到匹配的历史消息'

  return (
    <section className="lookup" aria-label="项目历史消息">
      <div className="row between wrap">
        <button type="button" ref={action} className="selected" onClick={toggle}>
          <History aria-hidden />
          {
            {
              idle: '查找历史消息',
              running: '停止查找',
              stopped: '继续查找',
              failed: '重试查找',
              done: '重新查找',
            }[phase]
          }
        </button>
        <small>本项目 · 未归档对话</small>
      </div>
      <small role="status">
        {phase === 'idle'
          ? '查找所有提问和回答，按原文匹配，英文字母不区分大小写。'
          : [progress, status].filter(Boolean).join(' · ')}
      </small>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {page?.items.map((hit, index) => (
        <button
          type="button"
          ref={index === 0 ? first : undefined}
          key={hit.sessionId + '/' + hit.seq}
          className="lookup-hit"
          onClick={() => locate(hit.sessionId, hit.seq)}
        >
          <span className="row">
            <strong className="grow cut">{hit.title}</strong>
            <small>第 {hit.seq} 轮</small>
          </span>
          <small>
            {hit.source === 'text' ? '提问' : '回答'} · {date(hit.updatedAt)}
          </small>
          <span className="lookup-text">
            <Excerpt hit={hit} query={query} />
          </span>
        </button>
      ))}
      {!busy && (previous || (phase === 'done' && page?.before)) && (
        <div className="row between wrap">
          {previous && (
            <button
              type="button"
              onClick={() => {
                action.current?.focus()
                show(previous)
                remember(undefined)
                setError('')
                setPhase('done')
              }}
            >
              <ArrowUp aria-hidden />
              上一页
            </button>
          )}
          {phase === 'done' && page?.before && (
            <button type="button" className="selected" onClick={() => void search(false)}>
              <ArrowDown aria-hidden />
              {count ? '下一页' : '继续查找'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
