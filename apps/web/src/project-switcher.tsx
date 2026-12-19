import { useEffect, useRef, useState } from 'react'
import { Bell, Check, ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react'
import type { ProjectRef } from '../../../packages/contracts/views.ts'
import './project-switcher.css'

export type ProjectTally = {
  id: string
  unread: number
  reviews: number
  incidents: number
  deadlines: number
}
const perPage = 6
type Result = { page: string; rows?: ProjectTally[] }
type Props = {
  projects: ProjectRef[]
  selected: string
  load: (ids: string[]) => Promise<ProjectTally[]>
  go: (project: string, to: 'work' | 'notifications') => void
}

function groups(t: ProjectTally) {
  const rest = t.unread - t.reviews - t.incidents - t.deadlines
  if (!t.unread) return '暂无未读'
  return [
    t.reviews && '评审 ' + t.reviews,
    t.incidents && '事件 ' + t.incidents,
    t.deadlines && '截止 ' + t.deadlines,
    rest && '其他 ' + rest,
  ]
    .filter(Boolean)
    .join(' · ')
}
export function ProjectSwitcher({ projects, selected, load, go }: Props) {
  const [search, setSearch] = useState('')
  const [start, setStart] = useState(0)
  const [result, show] = useState<Result>()
  const [refresh, reload] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const q = search.trim().toLowerCase()
  const matched = projects.filter(
    (p) => p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
  )
  const current = matched.findIndex((p) => p.id === selected)
  if (current > 0) matched.unshift(...matched.splice(current, 1))
  const offset = start < matched.length ? start : 0
  const page = matched.slice(offset, offset + perPage)
  const ids = page.map((p) => p.id).join(',')
  const value = result?.page === ids ? result : undefined
  const failed = !!value && !value.rows
  const busy = !!ids && !value
  useEffect(() => {
    if (!ids) {
      show(undefined)
      return
    }
    let active = true
    show(undefined)
    const timer = setTimeout(() => {
      load(ids.split(',')).then(
        (rows) => {
          if (active) show({ page: ids, rows })
        },
        () => {
          if (active) show({ page: ids })
        },
      )
    }, 150)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [ids, load, refresh])
  function filter(text: string) {
    setSearch(text)
    setStart(0)
  }
  function turn(n: number) {
    setStart(n)
    input.current?.focus()
  }
  return (
    <section className="ps-picker" aria-label="已加入的项目">
      <div className="ps-tools">
        <div className="ps-field">
          <Search aria-hidden size={15} />
          <input
            ref={input}
            type="text"
            aria-label="搜索项目名称或编号"
            autoComplete="off"
            value={search}
            placeholder="搜索项目名称或编号"
            onChange={(e) => filter(e.target.value)}
            maxLength={100}
          />
          {search && (
            <button
              type="button"
              className="icon"
              aria-label="清空项目搜索"
              onClick={() => {
                filter('')
                input.current?.focus()
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <button
          className="icon"
          type="button"
          title="刷新未读数"
          aria-label="刷新未读数"
          onClick={() => {
            if (ids && !busy) reload((x) => x + 1)
          }}
          aria-disabled={!ids || busy}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="ps-note" role="status">
        {busy
          ? '正在读取各项目的未读数…'
          : failed
            ? '未读数获取失败，仍可打开项目与通知。'
            : ids
              ? '选择项目进入需求池，点铃铛查看我的通知。'
              : '没有匹配的项目，请更换名称或编号。'}
      </div>
      {failed && (
        <button
          type="button"
          className="ps-retry"
          onClick={() => {
            reload((x) => x + 1)
            input.current?.focus()
          }}
        >
          重新加载
        </button>
      )}
      <ul className="ps-list" aria-label="项目与个人未读通知">
        {page.map((p) => {
          const row = value?.rows?.find((r) => r.id === p.id)
          return (
            <li key={p.id}>
              <button
                type="button"
                className="ps-project"
                aria-current={p.id === selected ? 'true' : undefined}
                onClick={() => go(p.id, 'work')}
              >
                <span className="ps-label">
                  <strong>{p.name}</strong>
                  {p.id === selected && <Check size={15} aria-hidden />}
                </span>
                <span className="ps-detail">
                  <code>{p.id}</code>
                  {row && <span>{groups(row)}</span>}
                </span>
              </button>
              <button
                className="ps-bell"
                type="button"
                data-unread={!!row?.unread}
                aria-label={'打开 ' + p.id + ' 的通知' + (row ? '，' + row.unread + ' 条未读' : '')}
                onClick={() => go(p.id, 'notifications')}
              >
                <Bell size={15} aria-hidden />
                {row ? <span>{row.unread}</span> : <span>通知</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {matched.length > perPage && (
        <div className="ps-paging">
          <span aria-live="polite">
            {offset + 1}–{offset + page.length} / {matched.length} 个项目
          </span>
          <button
            className="icon"
            type="button"
            aria-label="上一页项目"
            disabled={!offset}
            onClick={() => turn(offset - perPage)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            className="icon"
            type="button"
            aria-label="下一页项目"
            disabled={offset + page.length >= matched.length}
            onClick={() => turn(offset + perPage)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </section>
  )
}
