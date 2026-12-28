import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Session } from './host.ts'
import './tabs.css'

// Keep the visual order stable when switching. Eviction alone uses recency.
type Row = { id: string; tick: number }
const empty: Row[] = []
function reconcile(saved: Row[], sessions: Session[], id?: string) {
  const rows = saved.filter((t) => sessions.some((s) => !s.archived && s.id === t.id))
  if (!id || !sessions.some((s) => !s.archived && s.id === id))
    return rows.length === saved.length ? saved : rows
  const tick = Math.max(0, ...rows.map((r) => r.tick))
  const old = rows.find((r) => r.id === id)
  if (old?.tick === tick && saved.length === rows.length) return saved
  const next = { id, tick: tick + 1 }
  if (old) return rows.map((r) => (r === old ? next : r))
  if (rows.length === 8)
    rows.splice(rows.indexOf(rows.reduce((a, b) => (a.tick < b.tick ? a : b))), 1)
  return [...rows, next]
}

export function ChatTabs({
  project,
  sessions,
  selected,
  open,
  busy,
}: {
  project: string
  sessions?: Session[]
  selected?: string
  open: (s: string) => void
  busy: boolean
}) {
  const [byProject, update] = useState(() => new Map<string, Row[]>())
  const strip = useRef<HTMLDivElement>(null)
  const focusAfterClose = useRef(false)
  const previous = byProject.get(project) ?? empty
  const rows = sessions ? reconcile(previous, sessions, selected) : []
  useLayoutEffect(() => {
    if (sessions && rows !== previous) update((current) => new Map(current).set(project, rows))
  }, [project, previous, rows, sessions])
  useLayoutEffect(() => {
    const tab = strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')
    const reveal = () => tab?.parentElement?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    reveal()
    if (focusAfterClose.current) {
      focusAfterClose.current = false
      const fallback = document.querySelector<HTMLButtonElement>('header [aria-label="管理对话"]')
      const destination = tab ?? fallback
      destination?.focus()
    }
    // Opening the inspector or the tools dock can reduce the available width.
    if (!strip.current || !tab) return
    const observer = new ResizeObserver(reveal)
    observer.observe(strip.current)
    return () => observer.disconnect()
  }, [selected, project, rows.length])
  if (!selected || !sessions || rows.length < 2 || !rows.some((r) => r.id === selected)) return null
  function remove(index: number) {
    if (busy) return
    const next = rows.filter((_, i) => i !== index)
    focusAfterClose.current = true
    if (selected === rows[index]?.id) open(next[Math.min(index, next.length - 1)]!.id)
    update((current) => new Map(current).set(project, next))
  }
  return (
    <div ref={strip} className="chat-tabs" role="tablist" aria-label="最近的对话">
      {rows.map(({ id }, i) => {
        const session = sessions.find((s) => s.id === id)!
        const active = selected === id
        return (
          <div role="presentation" key={id} className={active ? 'current' : ''}>
            <button
              role="tab"
              id={'tab-' + id}
              title={session.title}
              aria-controls={active ? 'chat-panel' : undefined}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              disabled={busy}
              onClick={() => {
                if (!active) open(id)
              }}
              onKeyDown={(e) => {
                if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return
                const index =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? rows.length - 1
                      : e.key === 'ArrowLeft'
                        ? (i + rows.length - 1) % rows.length
                        : e.key === 'ArrowRight'
                          ? (i + 1) % rows.length
                          : -1
                if (e.key === 'Delete') {
                  e.preventDefault()
                  remove(i)
                }
                if (index >= 0) {
                  e.preventDefault()
                  strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus()
                  if (i !== index) open(rows[index]!.id)
                }
              }}
            >
              {session.active && <i aria-hidden="true" />}
              <span className="cut">{session.title}</span>
            </button>
            <button
              tabIndex={-1}
              title="关闭页签 · Delete"
              aria-label={'关闭页签 ' + session.title}
              disabled={busy}
              onClick={() => remove(i)}
            >
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
