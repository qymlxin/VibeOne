import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { statuses, type Turn } from './host.ts'
import './turn-index.css'

const limit = 40
export function TurnIndex({
  turns,
  viewport,
  jump,
}: {
  turns: Turn[]
  viewport: RefObject<HTMLDivElement | null>
  jump: (seq: number) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const [current, locate] = useState(turns.at(-1)!.seq)
  const [view, preview] = useState<number>()
  const [focus, move] = useState<number>()
  const pending = useRef(false)
  const first = turns[0]!.seq
  const last = turns.at(-1)!.seq
  const center = focus ?? current
  const offset = Math.max(
    0,
    Math.min(turns.length - limit, turns.findIndex((t) => t.seq === center) - limit / 2),
  )
  const items = turns.slice(offset, offset + limit)
  const selected = turns.find((t) => t.seq === view)
  const active = items.find((t) => t.seq === center)?.seq ?? items[0]!.seq
  useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    const sections = Array.from(node.querySelectorAll<HTMLElement>('.thread > article'))
    let scheduled = 0
    function inspect() {
      scheduled = 0
      if (!node || !sections.length) return
      if (node.scrollHeight - node.scrollTop - node.clientHeight < 12) return locate(last)
      // Find the last turn whose top has passed the upper part of the viewport.
      const top = node.getBoundingClientRect().top + Math.min(node.clientHeight / 5, 80)
      let lo = 0,
        hi = sections.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (sections[mid]!.getBoundingClientRect().top <= top) lo = mid + 1
        else hi = mid
      }
      const id = sections[Math.max(0, lo - 1)]?.dataset.seq
      if (id) locate(Number(id))
    }
    function schedule() {
      if (!scheduled) scheduled = requestAnimationFrame(inspect)
    }
    node.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    inspect()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(scheduled)
      node.removeEventListener('scroll', schedule)
    }
  }, [viewport, first, last, turns.length])
  useLayoutEffect(() => {
    const target = strip.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')
    if (pending.current) {
      pending.current = false
      target?.focus({ preventScroll: true })
    }
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, offset])
  return (
    <>
      <div
        className="turn-index"
        role="group"
        aria-label="轮次索引"
        ref={strip}
        onMouseLeave={() => {
          if (focus === undefined) preview(undefined)
        }}
        onBlur={(e) => {
          if (!pending.current && !e.currentTarget.contains(e.relatedTarget)) {
            preview(undefined)
            move(undefined)
          }
        }}
      >
        {items.map((turn, i) => (
          <button
            key={turn.id}
            aria-label={'第 ' + turn.seq + ' 轮'}
            tabIndex={active === turn.seq ? 0 : -1}
            aria-current={current === turn.seq ? 'step' : undefined}
            onMouseEnter={() => preview(turn.seq)}
            // Re-centering on pointer focus can move the target before pointerup.
            onFocus={() => preview(turn.seq)}
            onKeyDown={(e) => {
              if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                preview(undefined)
                e.preventDefault()
                return
              }
              const index = offset + i
              const next =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? turns.length - 1
                    : e.key === 'ArrowUp'
                      ? Math.max(0, index - 1)
                      : e.key === 'ArrowDown'
                        ? Math.min(turns.length - 1, index + 1)
                        : -1
              if (next < 0) return
              e.preventDefault()
              const dest = turns[next]!.seq
              pending.current = turn.seq !== dest
              preview(dest)
              move(dest)
            }}
            onClick={() => {
              preview(undefined)
              move(undefined)
              jump(turn.seq)
            }}
          />
        ))}
      </div>
      {selected && (
        <div className="turn-peek" aria-live="polite">
          <small>
            第 {selected.seq} 轮 · {statuses[selected.status]}
          </small>
          <strong>{selected.text.slice(0, 160)}</strong>
          {selected.answer && <p>{selected.answer.slice(0, 240)}</p>}
        </div>
      )}
    </>
  )
}
