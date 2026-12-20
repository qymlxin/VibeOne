import { useQueries } from '@tanstack/react-query'
import { ArrowUpRight, MessagesSquare, Plus } from 'lucide-react'
import { type Host, type Project, type Session } from './host.ts'
import { date } from './ui.tsx'

export function Home({
  host,
  projects,
  start,
  open,
}: {
  host: Host
  projects: Project[]
  start?: () => void
  open: (p: string, s: string) => void
}) {
  const queries = useQueries({
    queries: projects.map((project) => ({
      queryKey: ['space', project.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => host.space(project.id, signal),
      refetchInterval: 12000,
    })),
  })
  const all = queries
    .flatMap((q, i) =>
      (q.data?.sessions ?? [])
        .filter((s) => !s.archived)
        .map((session) => ({ session, project: projects[i]! })),
    )
    .sort((a, b) => b.session.updatedAt - a.session.updatedAt)
  const groups: [string, (s: Session) => boolean][] = [
    ['进行中', (s) => s.active],
    ['待处理', (s) => !s.active && (s.paused || s.queued > 0)],
    ['最近对话', (s) => !(s.queued || s.paused || s.active)],
  ]
  return (
    <div className="scroll">
      <div className="read home">
        <div className="row between">
          <h1>项目动态</h1>
          {start && (
            <button className="primary" onClick={start}>
              <Plus />
              新建对话
            </button>
          )}
        </div>
        {queries.some((q) => q.isError) && <p className="error">部分项目暂时无法同步</p>}
        {queries.some((q) => q.isPending) && <p>正在同步项目…</p>}
        {!all.length && <p>这里汇总各项目的对话与执行进度。</p>}
        {groups.map(([heading, predicate]) => {
          const rows = all.filter((row) => predicate(row.session))
          return rows.length ? (
            <section key={heading}>
              <h3>
                {heading} <small>{rows.length}</small>
              </h3>
              {rows.map(({ session: s, project: p }) => (
                <button key={p.id + s.id} className="wide" onClick={() => open(p.id, s.id)}>
                  <MessagesSquare />
                  <span className="grow cut">{s.title}</span>
                  <small className="cut">
                    {p.name} ·{' '}
                    {s.paused ? '已暂停' : s.queued ? s.queued + ' 条排队' : date(s.updatedAt)}
                  </small>
                  <ArrowUpRight />
                </button>
              ))}
            </section>
          ) : null
        })}
      </div>
    </div>
  )
}
