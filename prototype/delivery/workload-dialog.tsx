import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import type { Modal as Dialog } from '../../apps/web/src/ui.tsx'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import { WorkloadLimit, type Commit, type Heading } from './workload-limit.tsx'
import { MemberLine, TaskLine, stateText } from './workload-view.tsx'
import {
  memberFilters,
  taskFilters,
  workloadPageSize,
  type WorkloadMember,
  type WorkloadPage,
  type WorkloadQuery,
} from '../../packages/contracts/workload.ts'

type Props = {
  Modal: typeof Dialog
  plan: Heading
  stamp: string
  editable: boolean
  closed: boolean
  stale: boolean
  changed: boolean
  load: (query: WorkloadQuery) => Promise<WorkloadPage>
  commit: Commit
  close: () => void
  reload: () => void
  visit: (id: string, task?: string) => void
}
const memberText = { assigned: '本期分工', all: '全部成员', over: '超出上限', handover: '需交接' }
const taskText = { ...stateText, all: '未完成任务', handover: '需交接', unsplit: '未拆需求' }
const people: WorkloadQuery = { view: 'members', scope: 'assigned', offset: 0, q: '' }
const tasks: WorkloadQuery = { view: 'tasks', scope: 'all', offset: 0, q: '' }
type Selection = { row: WorkloadMember; prior: WorkloadQuery }

function Controls({
  query,
  update,
  selected,
}: {
  query: WorkloadQuery
  update: (query: WorkloadQuery) => void
  selected?: Selection
}) {
  const members = query.view === 'members'
  return (
    <div className="wl-toolbar">
      {!selected && (
        <div className="wl-tabs">
          <button type="button" aria-pressed={members} onClick={() => update(people)}>
            按成员
          </button>
          <button type="button" aria-pressed={!members} onClick={() => update(tasks)}>
            看任务
          </button>
        </div>
      )}
      {query.view === 'members' ? (
        <select
          aria-label="选择成员范围"
          value={query.scope}
          onChange={(e) =>
            update({ ...query, scope: e.target.value as typeof query.scope, offset: 0 })
          }
        >
          {memberFilters.map((s) => (
            <option key={s} value={s}>
              {memberText[s]}
            </option>
          ))}
        </select>
      ) : (
        <select
          aria-label="选择任务范围"
          value={query.scope}
          onChange={(e) =>
            update({ ...query, scope: e.target.value as typeof query.scope, offset: 0 })
          }
        >
          {taskFilters
            .filter((s) => !selected || s !== 'unsplit')
            .map((s) => (
              <option key={s} value={s}>
                {taskText[s]}
              </option>
            ))}
        </select>
      )}
      <input
        type="search"
        maxLength={180}
        aria-label={members ? '搜索成员' : '搜索任务或需求'}
        placeholder={members ? '成员姓名或编号' : '需求或任务标题、编号'}
        value={query.q}
        onChange={(e) => update({ ...query, q: e.target.value, offset: 0 })}
      />
    </div>
  )
}

type ListProps = Omit<Props, 'Modal' | 'commit'> & {
  query: WorkloadQuery
  selected?: Selection
  update: (query: WorkloadQuery) => void
  choose: (row: WorkloadMember) => void
  edit: (row: WorkloadMember) => void
  back: () => void
  focus?: string
  focused: () => void
}
function WorkloadList({
  query,
  selected,
  update,
  plan,
  load,
  close,
  stamp,
  editable,
  closed,
  stale,
  changed,
  reload,
  visit,
  choose,
  edit,
  back,
  focus,
  focused,
}: ListProps) {
  const [result, receive] = useState<{
    query: WorkloadQuery
    page?: WorkloadPage
    error?: string
  }>()
  const fields = useFormFocus('')
  const status = useRef<HTMLDivElement>(null)
  const restore = useRef(false)
  const current = result?.query === query ? result : undefined
  const page = current?.page
  const outdated = stale || changed || !!(page && page.stamp !== stamp)
  const members = query.view === 'members'
  const unit = members ? '人' : '项'
  useEffect(() => {
    if (selected) fields.current?.querySelector('select')?.focus()
  }, [selected, fields])
  useEffect(() => {
    let live = true
    const timer = setTimeout(
      () => {
        load(query)
          .then((page) => {
            if (live) receive({ query, page })
          })
          .catch((e) => {
            if (live)
              receive({
                query,
                error:
                  e instanceof Error && !(e instanceof TypeError)
                    ? e.message
                    : '暂时无法读取分工，请重试。',
              })
          })
      },
      query.q.trim() ? 150 : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [load, query])
  useEffect(() => {
    if (!current) return
    if (focus) {
      const buttons = fields.current?.querySelectorAll<HTMLButtonElement>('[data-member]') ?? []
      const target = Array.from(buttons).find((b) => b.dataset.member === focus)
      ;(target ?? status.current)?.focus()
      focused()
    } else if (restore.current) {
      restore.current = false
      status.current?.focus()
    }
  }, [current, focus, fields, focused])
  const turn = (offset: number) => {
    restore.current = true
    update({ ...query, offset })
  }
  return (
    <div className="form-frame wl-browser">
      <div className="form-fields" ref={fields}>
        <div className="wl-plan">
          {plan.name}
          {closed ? ' · 结项时的分工，点击任务查看当前详情' : ''}
        </div>
        {selected && (
          <div className="wl-id">
            <strong>{selected.row.name}</strong>
            <code>{selected.row.id}</code>
          </div>
        )}
        <Controls query={query} update={update} selected={selected} />
        <div tabIndex={-1} ref={status} className="wl-notice">
          {outdated && (
            <p role="alert" className="wl-danger">
              分工已变化，请重新核对。
            </p>
          )}
          {current?.error ? (
            <p role="alert" className="wl-danger">
              {current.error}{' '}
              <button className="link" type="button" onClick={() => turn(query.offset)}>
                <RefreshCw size={14} aria-hidden />
                重试
              </button>
            </p>
          ) : (
            <span role="status">
              {page
                ? '共 ' +
                  page.total +
                  ' ' +
                  unit +
                  (members ? ' · 未完成任务数 / 本期参考上限' : '')
                : '正在加载分工…'}
            </span>
          )}
        </div>
        {page && !page.items.length && (
          <p className="wl-empty">
            {query.q || query.offset
              ? '没有匹配的分工。'
              : members && query.scope === 'assigned' && !closed
                ? '本期暂无分工。选择“全部成员”可提前核对上限。'
                : '当前范围暂无记录。'}
          </p>
        )}
        {page?.view === 'members' &&
          page.items.map((row) => (
            <MemberLine
              key={row.id}
              row={row}
              select={() => choose(row)}
              edit={
                editable && !closed && !outdated && (row.eligible || row.limit !== undefined)
                  ? () => edit(row)
                  : undefined
              }
            />
          ))}
        {page?.view === 'tasks' &&
          page.items.map((row) => (
            <TaskLine
              key={row.requirement + '/' + (row.task?.id ?? '')}
              row={row}
              visit={() => visit(row.requirement, row.task?.id)}
            />
          ))}
      </div>
      <footer className="actions">
        <button type="button" className="outline" onClick={selected ? back : close}>
          {selected ? '返回' : '完成'}
        </button>
        <span className="grow" />
        {outdated ? (
          <button type="button" className="link" onClick={reload}>
            重新核对
          </button>
        ) : (
          page &&
          (!!page.offset || page.total > workloadPageSize) && (
            <div className="wl-pages">
              <button
                type="button"
                className="icon"
                aria-label="上一页"
                disabled={!page.offset}
                onClick={() => turn(Math.max(0, page.offset - workloadPageSize))}
              >
                <ChevronLeft size={17} aria-hidden />
              </button>
              <span>
                {Math.floor(page.offset / workloadPageSize) + 1} /{' '}
                {Math.max(1, Math.ceil(page.total / workloadPageSize))}
              </span>
              <button
                type="button"
                className="icon"
                aria-label="下一页"
                disabled={page.total <= page.offset + workloadPageSize}
                onClick={() => turn(page.offset + workloadPageSize)}
              >
                <ChevronRight size={17} aria-hidden />
              </button>
            </div>
          )
        )}
      </footer>
    </div>
  )
}

export function WorkloadDialog(props: Props) {
  const { Modal, plan, stamp, editable, closed, stale, changed, close, reload, commit } = props
  const [query, update] = useState<WorkloadQuery>(people)
  const [selected, select] = useState<Selection>()
  const [editor, edit] = useState<WorkloadMember>()
  const [busy, setBusy] = useState(false)
  const [focus, restore] = useState<string>()
  function choose(row: WorkloadMember) {
    select({ row, prior: query })
    update({ ...tasks, owner: row.id })
  }
  function back() {
    if (editor) {
      restore('edit/' + editor.id)
      edit(undefined)
    } else if (selected) {
      restore('view/' + selected.row.id)
      update(selected.prior)
      select(undefined)
    }
  }
  const title = editor
    ? editor.limit === undefined
      ? '设置上限'
      : '调整上限'
    : selected
      ? '成员任务'
      : '团队分工'
  return (
    <Modal
      title={title}
      busy={busy}
      close={() => {
        if (!busy) close()
      }}
    >
      {editor ? (
        <WorkloadLimit
          plan={plan}
          stamp={stamp}
          member={editor}
          stale={stale || !editable || closed}
          changed={changed}
          busy={busy}
          setBusy={setBusy}
          commit={commit}
          back={back}
          reload={reload}
        />
      ) : (
        <WorkloadList
          {...props}
          key={selected?.row.id ?? ''}
          query={query}
          selected={selected}
          update={update}
          choose={choose}
          edit={edit}
          back={back}
          focus={focus}
          focused={() => restore(undefined)}
        />
      )}
    </Modal>
  )
}
