import { useState, type ReactNode } from 'react'
import type { Page } from '../../../packages/contracts/views.ts'
import { usePage } from './api.ts'
import { Empty, Filters, Pager, SearchBox, Waiting } from './ui.tsx'

interface Window<T> {
  data?: Page<T>
  error: unknown
  refetch: () => unknown
  jump: (n: number) => void
}
export function Entries<T>({
  query,
  children,
  empty,
  emptyAction,
}: {
  query: Window<T>
  children: (item: T) => ReactNode
  empty: string
  emptyAction?: ReactNode
}) {
  if (!query.data) return <Waiting error={query.error} retry={query.refetch} />
  return (
    <>
      {query.error ? <Waiting error={query.error} retry={query.refetch} /> : null}
      {query.data.items.length ? (
        <>
          {query.data.items.map(children)}
          <Pager page={query.data} jump={query.jump} />
        </>
      ) : (
        <Empty action={emptyAction}>{empty}</Empty>
      )}
    </>
  )
}
export function Toolbar<K extends string>({
  filters,
  scope,
  change,
  query,
  search,
  placeholder,
  children,
}: {
  filters?: Record<K, string>
  scope?: K
  change?: (s: K) => void
  query: string
  search: (v: string) => void
  placeholder?: string
  children?: ReactNode
}) {
  return (
    <div className="toolbar">
      {filters && change && scope && <Filters options={filters} value={scope} change={change} />}
      {children}
      <span className="grow" />
      <SearchBox value={query} change={search} placeholder={placeholder} />
    </div>
  )
}
export function RequirementPicker({
  onlyActive = false,
  optional = false,
}: {
  onlyActive?: boolean
  optional?: boolean
}) {
  const [text, search] = useState('')
  const list = usePage('requirement', onlyActive ? 'active' : 'linkable', text)
  return (
    <div className="lookup">
      <label>
        查找需求{optional ? '（可选）' : ''}
        <input
          type="search"
          maxLength={180}
          placeholder="标题或编号"
          value={text}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <label>
        关联需求
        <select name="requirement" required={!optional} defaultValue="">
          <option value="">
            {list.isPending
              ? '正在查找…'
              : optional
                ? '暂不关联'
                : list.data?.total
                  ? '请选择需求'
                  : '无匹配需求'}
          </option>
          {list.data?.items.map((i) => (
            <option key={i.id} value={i.id + '@' + i.version}>
              {i.id} · {i.title}
            </option>
          ))}
        </select>
      </label>
      <Pager page={list.data} jump={list.jump} />
      {list.error && <Waiting error={list.error} retry={list.refetch} />}
    </div>
  )
}
