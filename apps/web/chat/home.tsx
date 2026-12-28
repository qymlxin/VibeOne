import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, MessagesSquare, Plus, RefreshCw } from 'lucide-react'
import { type ActivityFilter, type Host, type Profile } from './host.ts'
import { date } from './ui.tsx'
import './home.css'

const filters = [
  ['all', '全部'],
  ['active', '执行中'],
  ['waiting', '待处理'],
  ['recent', '最近'],
] as const
const labels = { active: '进行中', waiting: '待处理', recent: '最近对话' }

export function Home({
  host,
  profile,
  start,
  open,
}: {
  host: Host
  profile: Profile
  start?: () => void
  open: (project: string, session: string) => void
}) {
  const [filter, select] = useState<'all' | ActivityFilter>('all')
  const [page, go] = useState(0)
  const projects = new Map(profile.projects.map((p) => [p.id, p]))
  const query = useQuery({
    queryKey: ['overview', profile.user.id, [...projects.keys()], filter, page],
    queryFn: ({ signal }) => host.overview(filter, page, signal),
    refetchInterval: page === 0 ? 12000 : false,
    refetchOnWindowFocus: page === 0,
    retry: false,
    gcTime: 0,
  })
  const { data } = query
  const counts = data && {
    ...data.counts,
    all: data.counts.active + data.counts.waiting + data.counts.recent,
  }
  const total = counts?.[filter] ?? 0
  const missing = data?.items.some((s) => !projects.has(s.project))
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
        <div role="group" aria-label="动态筛选" className="row wrap overview-filters">
          {filters.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => {
                select(key)
                go(0)
              }}
            >
              {label} <span>{counts?.[key] ?? '–'}</span>
            </button>
          ))}
          <button
            className="icon"
            title="刷新动态"
            aria-label="刷新动态"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw />
          </button>
        </div>
        {query.isError ? (
          <p className="error" role="alert">
            暂时无法同步动态。<button onClick={() => void query.refetch()}>重试动态</button>
          </p>
        ) : !data ? (
          <p role="status">{query.isPaused ? '离线，等待重新连接。' : '正在同步项目…'}</p>
        ) : missing ? (
          <p role="alert">可见项目已变更，请重新连接。</p>
        ) : !data.items.length ? (
          <p role="status">
            {page
              ? '本页已无记录。'
              : filter === 'all'
                ? '这里汇总各项目的对话与执行进度。'
                : '这个分类暂无对话。'}
          </p>
        ) : (
          (Object.keys(labels) as ActivityFilter[]).map((key) => {
            const rows = data.items.filter(
              (s) => (s.active ? 'active' : s.paused || s.queued ? 'waiting' : 'recent') === key,
            )
            return rows.length ? (
              <section key={key} aria-label={labels[key]}>
                <h3>
                  {labels[key]} <small>{data.counts[key]}</small>
                </h3>
                {rows.map((s) => (
                  <button
                    key={s.project + ':' + s.id}
                    className="wide"
                    onClick={() => open(s.project, s.id)}
                  >
                    {s.active ? <i className="active-indicator" /> : <MessagesSquare />}
                    <span className="grow cut">{s.title}</span>
                    <small className="cut">
                      {projects.get(s.project)?.name} ·{' '}
                      {s.active
                        ? '执行中'
                        : s.paused
                          ? '已暂停'
                          : s.queued
                            ? s.queued + ' 条排队'
                            : date(s.updatedAt)}
                    </small>
                    <ArrowUpRight />
                  </button>
                ))}
              </section>
            ) : null
          })
        )}
        {(page > 0 || total > 24) && (
          <div className="row between overview-pages">
            <button
              disabled={!page || query.isFetching}
              onClick={() => go(data?.items.length ? page - 1 : 0)}
            >
              {page && !data?.items.length && !query.isFetching ? '返回首页' : '上一页'}
            </button>
            <small role="status">第 {page + 1} 页</small>
            <button
              disabled={query.isFetching || (page + 1) * 24 >= total}
              onClick={() => go(page + 1)}
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
