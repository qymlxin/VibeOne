import { useEffect, useRef, type ReactNode } from 'react'

export function TaskRecord({
  id,
  selected,
  refocus,
  children,
}: {
  id: string
  selected?: string
  refocus?: number
  children: ReactNode
}) {
  const target = useRef<HTMLElement>(null)
  const active = selected === id
  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => {
      target.current?.focus({ preventScroll: true })
      target.current?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, refocus])
  return (
    <section
      ref={target}
      tabIndex={active ? -1 : undefined}
      aria-label={active ? '当前任务 ' + id : undefined}
      className="record task-detail"
    >
      {children}
    </section>
  )
}
export function MissingTask({ id }: { id: string }) {
  return (
    <p className="note" role="status">
      当前任务列表中已找不到 {id}，请核对最新分工。
    </p>
  )
}
