import { personalApp } from './personal.ts'
import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, GripVertical, Pencil, X } from 'lucide-react'
import { bytes, type Host, type Session, type Agent } from './host.ts'
import type { Apply } from './ui.tsx'
import './queue.css'

type Waiting = { id: string; seq: number; agentId: string; text: string; editable: boolean }
type Order = { previous: string[]; items: Waiting[] }
const sameIds = (a: string[], b: Waiting[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]?.id)
export function QueuePanel({
  host,
  pid,
  session,
  agents,
  apply,
  busy,
}: {
  host: Host
  pid: string
  session: Session
  agents: Agent[]
  apply?: Apply
  busy: boolean
}) {
  const drag = useRef<string>('')
  const [order, arrange] = useState<Order>()
  const [review, edit] = useState<{ item: Waiting; op: 'revise' | 'cancel'; text: string }>()
  const queue = useQuery({
    queryKey: ['queue', pid, session.id],
    queryFn: ({ signal }) => host.resource<{ items: Waiting[] }>(pid, 'queue', session.id, signal),
    refetchInterval: 2200,
    gcTime: 0,
  })
  const current = queue.data?.items ?? []
  const items = order?.items ?? current
  const changed = !!order && !sameIds(order.previous, current)
  const stale =
    !!review &&
    !current.some(
      (t) =>
        t.id === review.item.id &&
        t.text === review.item.text &&
        (review.op === 'cancel' || t.editable),
    )
  const blocked = busy || changed || stale || queue.isError
  function move(id: string, to: number) {
    const from = items.findIndex((t) => t.id === id)
    const item = items[from]
    if (!apply || blocked || !item || from === to || !items[to]) return
    const previous = order?.previous ?? current.map((t) => t.id)
    const next = items.slice()
    next.splice(from, 1)
    next.splice(to, 0, item)
    arrange(sameIds(previous, next) ? undefined : { previous, items: next })
  }
  const length = bytes(review?.text ?? '')
  return (
    <>
      <div className="row between wrap">
        <strong className="cut">{session.title}</strong>
        <small>
          {session.paused ? '队列已暂停' : session.active ? '执行中' : '等待执行'} ·{' '}
          {current.length} / 20
        </small>
      </div>
      {personalApp && current.length > 0 && (
        <small>
          本次启用前排队的消息不会自动执行。若旧消息挡在队首，可核对并取消，或新建对话。
        </small>
      )}
      {queue.isPending && <p role="status">载入队列…</p>}
      {queue.isError && (
        <p role="alert">
          队列未同步。<button onClick={() => void queue.refetch()}>重试</button>
        </p>
      )}
      {(changed || stale) && (
        <div className="error" role="alert">
          队列已变化。请返回最新列表，重新核对后再操作。
        </div>
      )}
      {review && apply ? (
        <>
          <strong>
            #{review.item.seq} ·{' '}
            {review.op === 'cancel' ? '取消这条排队消息？' : '修改等待中的消息'}
          </strong>
          {review.op === 'cancel' ? (
            <p className="queue-review">{review.item.text}</p>
          ) : (
            <>
              <textarea
                rows={7}
                autoFocus
                aria-label="排队消息"
                value={review.text}
                disabled={busy}
                onChange={(e) => edit({ ...review, text: e.target.value })}
              />
              <small>{length.toLocaleString('zh-CN')} / 32,000 字节 · 保留原接收者和附件</small>
            </>
          )}
          <div className="actions">
            <button disabled={busy} onClick={() => edit(undefined)}>
              返回列表
            </button>
            {review.op === 'cancel' ? (
              <button
                className="danger"
                disabled={blocked}
                onClick={() => void apply({ type: 'turn.cancel', id: review.item.id })}
              >
                确认取消此条
              </button>
            ) : (
              <button
                className="primary"
                disabled={
                  blocked ||
                  review.text === review.item.text ||
                  !review.text.trim() ||
                  length > 32000 ||
                  review.text.includes('\0')
                }
                onClick={() =>
                  void apply({
                    type: 'turn.revise',
                    id: review.item.id,
                    previous: review.item.text,
                    text: review.text,
                  })
                }
              >
                保存修改
              </button>
            )}
          </div>
        </>
      ) : items.length ? (
        <>
          <small>按即将执行的顺序排列。调整等待消息不影响正在执行的任务和对话编号。</small>
          <ol className="queue-items">
            {items.map((item, i) => {
              const name = agents.find((a) => a.id === item.agentId)?.name
              return (
                <li
                  key={item.id}
                  onDragOver={(e) => {
                    if (drag.current) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    if (!drag.current) return
                    e.preventDefault()
                    move(drag.current, i)
                    drag.current = ''
                  }}
                >
                  <div className="row">
                    {apply && (
                      <span
                        draggable={!blocked}
                        className="queue-grip"
                        aria-hidden
                        title="拖动调整顺序"
                        onDragStart={(e) => {
                          drag.current = item.id
                          e.dataTransfer.setData('text/plain', 'VibeOne')
                          e.dataTransfer.effectAllowed = 'move'
                        }}
                        onDragEnd={() => {
                          drag.current = ''
                        }}
                      >
                        <GripVertical />
                      </span>
                    )}
                    <strong className="cut grow" title={name}>
                      #{item.seq} {name}
                    </strong>
                    {apply && (
                      <div className="row">
                        <button
                          className="icon"
                          aria-label={'上移 #' + item.seq}
                          disabled={blocked || !i}
                          onClick={() => move(item.id, i - 1)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          className="icon"
                          aria-label={'下移 #' + item.seq}
                          disabled={blocked || i === items.length - 1}
                          onClick={() => move(item.id, i + 1)}
                        >
                          <ArrowDown />
                        </button>
                        {item.editable && (
                          <button
                            className="icon"
                            aria-label={'修改 #' + item.seq}
                            disabled={blocked || !!order}
                            onClick={() => edit({ item, op: 'revise', text: item.text })}
                          >
                            <Pencil />
                          </button>
                        )}
                        <button
                          className="icon"
                          aria-label={'取消 #' + item.seq}
                          disabled={blocked || !!order}
                          onClick={() => edit({ item, op: 'cancel', text: item.text })}
                        >
                          <X />
                        </button>
                      </div>
                    )}
                  </div>
                  <details>
                    <summary>{item.text.slice(0, 140)}</summary>
                    <p className="queue-review" dir="auto">
                      {item.text}
                    </p>
                  </details>
                </li>
              )
            })}
          </ol>
          {apply && (
            <div className="row wrap">
              {order ? (
                <>
                  <button disabled={busy} onClick={() => arrange(undefined)}>
                    恢复顺序
                  </button>
                  <span className="grow" />
                  <button
                    className="primary"
                    disabled={blocked}
                    onClick={() =>
                      void apply({
                        type: 'session.order',
                        id: session.id,
                        previous: order.previous,
                        turnIds: items.map((t) => t.id),
                      })
                    }
                  >
                    保存顺序
                  </button>
                </>
              ) : (
                <>
                  <small className="grow">拖动手柄或使用上下按钮调整</small>
                  <button
                    disabled={busy || queue.isError}
                    onClick={() =>
                      void apply({ type: 'session.pause', id: session.id, value: !session.paused })
                    }
                  >
                    {session.paused ? '继续排队' : '暂停队列'}
                  </button>
                </>
              )}
            </div>
          )}
          <span role="status" className="queue-notice">
            {order ? '顺序未保存，当前顺序 ' + items.map((t) => t.seq).join('、') : ''}
          </span>
        </>
      ) : (
        queue.data && <p>没有等待中的消息。</p>
      )}
    </>
  )
}
