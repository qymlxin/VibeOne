import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownToLine, ChevronLeft, ChevronRight } from 'lucide-react'
import { goTo, type useHistory } from './transcript.tsx'
import type { Host, Session } from './host.ts'
import './locate.css'

type Target = { project: string; session: string; seq: number; before: number }

export function useReading(
  host: Host,
  project: string,
  session: Session | undefined,
  live: ReturnType<typeof useHistory>,
  follow: { current: boolean },
) {
  const [target, set] = useState<Target>()
  const point = target?.project === project && target.session === session?.id ? target : undefined
  const query = useQuery({
    queryKey: ['window', project, point?.session, point?.before],
    enabled: !!point && !session?.archived,
    queryFn: ({ signal }) => host.history(project, point!.session, point!.before, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const selected =
    point &&
    !session?.archived &&
    !query.data?.session.archived &&
    query.data?.turns.some((t) => t.seq === point.seq)
  useEffect(() => {
    if (!selected || !point) return
    follow.current = false
    const frame = requestAnimationFrame(() => goTo(point.seq))
    return () => cancelAnimationFrame(frame)
  }, [point, selected, follow])
  function seek(id: string, seq: number, before = seq + 20) {
    follow.current = false
    set({ project, session: id, seq, before })
  }
  function exit() {
    follow.current = true
    set(undefined)
  }
  const page = query.data
  const turns = selected ? page!.turns : []
  const first = turns[0]?.seq ?? 0,
    last = turns.at(-1)?.seq ?? 0
  const count = Math.max(page?.session.turnCount ?? 0, session?.turnCount ?? 0)
  const history = point
    ? {
        ...live,
        turns,
        canLoad: false,
        failed: false,
        loading: false,
        pending: query.isPending && !session?.archived,
        error: false,
      }
    : live
  return { history, seek, exit, point, first, last, count, selected, query }
}

export function WindowBar({ reading }: { reading: ReturnType<typeof useReading> }) {
  const { point, seek, exit, query, first, last, count, history, selected } = reading
  if (!point) return null
  return (
    <div className="history-window" role="group" aria-label="历史定位">
      {query.isError ? (
        <>
          <span role="alert">定位失败</span>
          <button onClick={() => void query.refetch()}>重试定位</button>
        </>
      ) : history.pending ? (
        <span role="status">正在定位第 {point.seq} 轮…</span>
      ) : !selected ? (
        <span role="status">消息已归档或不可用</span>
      ) : (
        <>
          <span role="status">
            历史 · {first}–{last} / {count}
          </span>
          <button disabled={first <= 1} onClick={() => seek(point.session, first - 1, first)}>
            <ChevronLeft />
            上一页
          </button>
          <button disabled={last >= count} onClick={() => seek(point.session, last + 1, last + 41)}>
            下一页
            <ChevronRight />
          </button>
        </>
      )}
      <button onClick={exit}>
        <ArrowDownToLine />
        回到最新
      </button>
    </div>
  )
}
