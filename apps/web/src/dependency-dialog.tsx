import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { useFormFocus } from './form-focus.ts'
import type { Modal as Dialog } from './ui.tsx'
import {
  Choice,
  DependencyRow,
  dependencyPageSize,
  dependencyReasonLimit,
  type Section,
  type Group,
  type Link,
  type Peer,
  type Past,
  type Page,
  type Anchor,
  type Submission,
} from './dependency-view.tsx'

type Action = { peer: Peer; link?: Link }
type Props = {
  Modal: typeof Dialog
  section: Section
  project: string
  target: Anchor
  data: Group
  edit: boolean
  stale: boolean
  linksChanged?: boolean
  visit: (id: string) => void
  close: () => void
  reload: () => void
  candidates: (search: string, offset: number) => Promise<Page<Peer>>
  history: (offset: number) => Promise<Page<Past>>
  save: (input: Submission, key: string) => Promise<void>
}

const ref = ({ id, version }: Anchor) => ({ id, version })
const sections = ['waiting', 'blocking', 'history'] as const

function Pager({ page, jump }: { page: Page<unknown>; jump: (offset: number) => void }) {
  const { offset, total } = page
  if (!offset && total <= dependencyPageSize) return null
  return (
    <div className="dp-pagination">
      <button
        type="button"
        className="icon"
        aria-label="上一页"
        disabled={!offset}
        onClick={() => jump(Math.max(0, offset - dependencyPageSize))}
      >
        <ChevronLeft size={17} />
      </button>
      <span>
        {Math.floor(offset / dependencyPageSize) + 1} /{' '}
        {Math.max(1, Math.ceil(total / dependencyPageSize))}
      </span>
      <button
        type="button"
        className="icon"
        aria-label="下一页"
        disabled={offset + dependencyPageSize >= total}
        onClick={() => jump(offset + dependencyPageSize)}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  )
}

function Decision({ target, action }: { target: Anchor; action: Action }) {
  const { peer, link } = action
  return (
    <div className="dp-decision">
      <span>
        下游需求 · {target.id} · v{target.version}
      </span>
      <strong>{target.title}</strong>
      <span>
        {link ? '解除前置' : '等待前置'} · {peer.id} · v{peer.version}
      </span>
      <strong>{peer.title}</strong>
      {link && <p>添加时说明 · {link.reason}</p>}
      <p>
        {link
          ? '解除后，提交发布计划时不再等待这条前置。原关系和本次决定均保留。'
          : '可以并行设计、开发和验收。前置交付后才能提交发布计划。'}
      </p>
    </div>
  )
}

export function DependencyDialog({
  Modal,
  section,
  project,
  target,
  data,
  edit,
  stale: unavailable,
  linksChanged,
  visit,
  close,
  reload,
  candidates,
  history,
  save,
}: Props) {
  const [view, select] = useState<Section>(section)
  const [action, set] = useState<Action>()
  const [search, query] = useState('')
  const [offset, jump] = useState(0)
  const [attempt, retry] = useState(0)
  const [results, loaded] = useState<Page<Peer>>()
  const [past, restore] = useState<Page<Past>>()
  const [loadError, problem] = useState('')
  const [reason, write] = useState('')
  const [failure, report] = useState('')
  const [lost, mark] = useState(false)
  const [busy, wait] = useState(false)
  const working = useRef(false)
  const key = useRef<string>(undefined)
  const fields = useFormFocus(failure)
  const status = useRef<HTMLDivElement>(null)
  const navigate = useRef(false)
  const operation = action?.link ? '解除' : '添加'
  // A lost response may already have produced the latest relation. Permit only
  // the identical replay from the frozen transaction in that case.
  const stale = unavailable || (!!linksChanged && !failure && !busy)
  const ready = !!action && !!reason.trim() && !busy && !stale && (!failure || lost)
  const title = action ? operation + '前置依赖' : view === 'search' ? '添加前置' : '交付依赖'
  const tabs = {
    waiting: '等待前置 ' + data.waiting.length,
    blocking: '阻塞下游 ' + data.blocking.length,
    history: '历史 ' + data.history,
  }
  const list = view === 'search' ? results : past
  useEffect(() => {
    if (action || !(view === 'search' || view === 'history')) return
    let live = true
    const done = () => {
      if (live && navigate.current) {
        navigate.current = false
        requestAnimationFrame(() => status.current?.focus())
      }
    }
    const timer = setTimeout(
      () => {
        const pending =
          view === 'search'
            ? candidates(search.trim(), offset).then((page) => {
                if (live) loaded(page)
              })
            : history(offset).then((page) => {
                if (live) restore(page)
              })
        pending
          .catch((error) => {
            if (live)
              problem(
                error instanceof Error && !(error instanceof TypeError)
                  ? error.message
                  : '暂时无法读取依赖，请重试。',
              )
          })
          .finally(done)
      },
      view === 'search' && search ? 180 : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [view, search, offset, attempt, action, candidates, history])
  useEffect(() => {
    if (fields.current) fields.current.scrollTop = 0
    if (action || view === 'search') fields.current?.querySelector('input')?.focus()
  }, [action, view, fields])
  function clear() {
    loaded(undefined)
    restore(undefined)
    problem('')
  }
  function move(offset: number) {
    navigate.current = true
    clear()
    jump(offset)
  }
  function sectionTo(next: Section) {
    if (view === next) return
    clear()
    jump(0)
    select(next)
  }
  function back() {
    if (working.current) return
    if (action && !failure && !stale) {
      set(undefined)
      write('')
      clear()
      return
    }
    close()
  }
  function dismiss() {
    if (!working.current) close()
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || !action || working.current) return
    working.current = true
    wait(true)
    key.current ??= crypto.randomUUID()
    report('')
    const base = {
      ...ref(target),
      revision: data.revision,
      reason: reason.trim(),
      upstream: ref(action.peer),
    }
    const input: Submission = action.link
      ? {
          ...base,
          type: 'requirement.dependencyRemove',
          relation: { id: action.link.id, version: action.link.version },
        }
      : { ...base, type: 'requirement.dependencyAdd' }
    try {
      await save(input, key.current)
    } catch (error) {
      mark(error instanceof TypeError)
      report(
        error instanceof TypeError
          ? '连接中断，原样重试或重新核对结果。'
          : error instanceof Error
            ? error.message
            : '提交失败，请重新核对。',
      )
    } finally {
      working.current = false
      wait(false)
    }
  }
  return (
    <Modal title={title} close={dismiss} busy={busy}>
      <form className="form-frame dp-dialog" onSubmit={submit}>
        <div className="form-fields" ref={fields}>
          <div className="dp-sub">
            {project} · {target.id}
          </div>
          {action ? (
            <>
              <Decision target={target} action={action} />
              <label>
                {operation}原因
                <input
                  value={reason}
                  required
                  maxLength={dependencyReasonLimit}
                  placeholder={action.link ? '说明为什么不再等待' : '说明发布前需要的交付项'}
                  onChange={(e) => write(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
                  }}
                  disabled={busy || stale || !!failure}
                />
              </label>
              <small>原因保存在双方动态中，项目成员可见。</small>
              {failure && (
                <p className="dp-alert" data-submit-error tabIndex={-1} role="alert">
                  {failure}
                </p>
              )}
            </>
          ) : (
            <>
              <strong className="dp-title">{target.title}</strong>
              {view === 'search' ? (
                <label>
                  搜索前置需求
                  <input
                    type="search"
                    value={search}
                    maxLength={180}
                    placeholder="标题或编号"
                    onChange={(e) => {
                      clear()
                      query(e.target.value)
                      jump(0)
                    }}
                  />
                </label>
              ) : (
                <div className="dp-tabs">
                  {sections.map((part) => (
                    <button
                      type="button"
                      key={part}
                      aria-pressed={part === view}
                      onClick={() => sectionTo(part)}
                    >
                      {tabs[part]}
                    </button>
                  ))}
                </div>
              )}
              {view === 'waiting' || view === 'blocking' ? (
                <>
                  {view === 'blocking' && !!data.blocking.length && (
                    <p className="dp-sub">需要解除时，请前往对应下游需求。</p>
                  )}
                  {data[view].length ? (
                    data[view].map((entry) => (
                      <DependencyRow
                        key={entry.id}
                        entry={entry}
                        direction={view}
                        visit={visit}
                        remove={
                          edit && !stale && view === 'waiting'
                            ? () => set({ peer: entry.peer, link: entry })
                            : undefined
                        }
                      />
                    ))
                  ) : (
                    <p className="dp-empty">
                      {view === 'waiting' ? '没有等待中的前置需求。' : '没有正在等待本需求的下游。'}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="dp-sub" ref={status} tabIndex={-1}>
                    {loadError ? (
                      <div role="alert" className="dp-alert">
                        {loadError}{' '}
                        <button
                          type="button"
                          className="link"
                          onClick={() => {
                            clear()
                            navigate.current = true
                            retry((n) => n + 1)
                          }}
                        >
                          <RefreshCw size={14} aria-hidden />
                          重试
                        </button>
                      </div>
                    ) : !list ? (
                      <span role="status">正在加载…</span>
                    ) : (
                      <span role="status">
                        {view === 'search' ? '可选需求' : '历史记录'} · {list.total} 条
                      </span>
                    )}
                  </div>
                  {list && !list.items.length && (
                    <p className="dp-empty">
                      {view === 'history'
                        ? '暂无依赖历史。'
                        : search
                          ? '没有匹配的在途需求。'
                          : '暂无可选的前置需求。'}
                    </p>
                  )}
                  {view === 'history' &&
                    past?.items.map((entry) => (
                      <DependencyRow
                        past
                        entry={entry}
                        direction={entry.direction}
                        key={entry.id}
                        visit={visit}
                      />
                    ))}
                  {view === 'search' &&
                    results?.items.map((peer) => (
                      <Choice key={peer.id} peer={peer} pick={() => set({ peer })} />
                    ))}
                </>
              )}
            </>
          )}
          {stale && (
            <p className="dp-alert" role="alert">
              工作台信息已过期，请重新核对。
            </p>
          )}
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={back} disabled={busy}>
            {action && !failure && !stale ? (
              <>
                <ArrowLeft size={14} aria-hidden />
                返回
              </>
            ) : action || view === 'search' ? (
              '取消'
            ) : (
              '完成'
            )}
          </button>
          <span className="grow" />
          {!action && (view === 'search' || view === 'history') && list && (
            <Pager page={list} jump={move} />
          )}
          {(failure || stale) && (
            <button className="link" disabled={busy} type="button" onClick={reload}>
              重新核对
            </button>
          )}
          {action && (
            <button type="submit" className="primary" disabled={!ready}>
              {busy ? '提交中…' : lost ? '原样重试' : '确认' + operation}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}
