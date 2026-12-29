import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, Boxes, ClipboardList, Plus, RefreshCw, Search } from 'lucide-react'
import { defineApp, type AppContext } from '../../../../packages/plugin-sdk/src/app.ts'
import { HostError, match, type Host, type Project } from '../host.ts'
import { mountProjectApp } from '../project-app.ts'
import {
  blank,
  brief,
  issue,
  phases,
  priorities,
  readRecords,
  type Entry,
  type Requirement,
} from './model.ts'
import { Delivery, Detail } from './Detail.tsx'
import { Editor } from './Editor.tsx'
import { Share } from './Share.tsx'
import './style.css'

type Guard = RefObject<(() => boolean) | null>
type Props = {
  host: Host
  project: Project
  seed: string
  guard: Guard
  start: (text: string) => void
  close: () => void
}

// Mount the trusted bundled App on demand, even with an empty external catalog.
export default function Requirements({ host, project, guard, start, close, seed }: Props) {
  const [content, show] = useState<ReactNode>()
  const actions = useRef({ start, close })
  useLayoutEffect(() => {
    actions.current = { start, close }
  })
  useEffect(() => {
    let live = true
    const app = defineApp((ctx) => {
      ctx.panels.register('space', () => (
        <Space ctx={ctx} seed={seed} guard={guard} close={() => actions.current.close()} />
      ))
    })
    const mount = mountProjectApp(host, project, 'requirements', app, (text) =>
      actions.current.start(text),
    )
    mount.ready
      .then((panel) => {
        if (live) show(panel({ visible: true }) as ReactNode)
      })
      .catch(() => {
        if (live)
          show(
            <p role="alert" className="danger">
              需求面板加载失败。请关闭后重试。
            </p>,
          )
      })
    return () => {
      live = false
      void mount.close()
    }
  }, [host, project, guard, seed])
  return content ?? <small role="status">加载需求空间…</small>
}
type Mode = 'browse' | 'edit' | 'draft' | 'export' | 'delivery'
type Plan = { id: string; previous: string; card: Requirement }
function fresh(seed = ''): Plan {
  return { id: crypto.randomUUID(), previous: '', card: blank(seed) }
}

function Space({
  ctx,
  seed,
  guard,
  close,
}: {
  ctx: AppContext
  seed: string
  guard: Guard
  close: () => void
}) {
  const workbench = ctx.services.workbench
  const request = workbench.request!
  const project = workbench.snapshot() as { id: string; name: string; writable: boolean }
  const writable = project.writable
  const [records, update] = useState<ReturnType<typeof readRecords>>()
  const [reading, load] = useState(true)
  const [busy, wait] = useState(false)
  const [query, filter] = useState('')
  const [archive, archived] = useState(false)
  const [selected, select] = useState('')
  const [mode, choose] = useState<Mode>(seed && writable ? 'edit' : 'browse')
  const [plan, edit] = useState<Plan>(() => fresh(seed))
  const [dirty, mark] = useState(!!seed)
  const [discard, confirm] = useState<'close' | 'return'>()
  const [problem, warn] = useState('')
  const [conflict, stale] = useState(false)
  const [notice, notify] = useState('')
  const writing = useRef(false)
  const main = useRef<HTMLElement>(null)
  const list = useRef<HTMLInputElement>(null)
  const stay = useRef<HTMLButtonElement>(null)
  const items = records?.entries ?? []
  const active = items.filter((e) => !e.card.archived).length
  const rows = items.filter(
    (e) => e.card.archived === archive && (!query.trim() || match(brief(e.card), query)),
  )
  const current = rows.find((e) => e.id === selected) ?? rows[0]
  const open = mode !== 'browse' || !!selected
  const browsing = mode === 'browse'
  const blocked = busy || reading
  const status = problem || notice
  const clear = () => {
    warn('')
    notify('')
    stale(false)
  }
  async function refresh() {
    load(true)
    clear()
    try {
      const data = readRecords(await request('records.read'))
      update(data)
    } catch {
      warn('无法读取需求。请检查连接与 Host 版本后重试。')
    } finally {
      load(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [request])
  useLayoutEffect(() => {
    guard.current = () => {
      if (writing.current) return false
      if (discard) {
        confirm(undefined)
        return false
      }
      if (!dirty) return true
      confirm('close')
      return false
    }
    return () => {
      guard.current = null
    }
  }, [guard, dirty, discard])
  useEffect(() => {
    if (discard) stay.current?.focus()
  }, [discard])
  useEffect(() => {
    if ((mode === 'browse' && selected) || mode === 'delivery')
      main.current?.querySelector<HTMLElement>('.req-head')?.focus()
  }, [mode, selected])
  function back() {
    if (dirty) confirm('return')
    else finish()
  }
  function finish() {
    clear()
    mark(false)
    choose('browse')
    confirm(undefined)
    if (!selected) requestAnimationFrame(() => list.current?.focus())
  }
  function start(entry?: Entry) {
    clear()
    edit(entry ? { id: entry.id, previous: entry.revision, card: entry.card } : fresh())
    mark(false)
    choose('edit')
  }
  function pick(entry: Entry) {
    clear()
    select(entry.id)
  }
  function view(value: boolean) {
    clear()
    select('')
    archived(value)
    filter('')
  }
  async function save({ id, previous, card }: Plan) {
    if (writing.current || reading || !writable) return
    clear()
    const invalid = issue(card)
    if (invalid) {
      warn(invalid)
      return
    }
    writing.current = true
    wait(true)
    try {
      const revision = await request('records.save', { id, previous, value: JSON.stringify(card) })
      if (typeof revision !== 'string' || !revision) throw Error()
      const saved = { id, revision, card, updatedAt: Date.now() }
      update((old) => ({
        entries: [saved, ...(old?.entries ?? []).filter((e) => e.id !== id)],
        skipped: old?.skipped ?? 0,
      }))
      const moved = archive !== card.archived
      finish()
      select(moved ? '' : id)
      filter('')
      notify(
        moved
          ? card.archived
            ? '已归档，可在已归档列表中恢复。'
            : '已恢复至需求列表。'
          : '需求已保存。',
      )
    } catch (error) {
      const status = error instanceof HostError ? error.status : 0
      stale(status === 409)
      warn(
        status === 409
          ? '这条需求已在其他窗口修改，未覆盖。请核对最新内容。'
          : status === 413
            ? '已达到单条或项目存储上限。请精简需求后重试。'
            : status === 403
              ? '当前账号无法保存此项目需求。'
              : '未收到保存回执。请保留原文并重试。',
      )
    } finally {
      writing.current = false
      wait(false)
    }
  }
  function empty() {
    if (query.trim()) return '没有匹配的需求'
    return archive ? '还没有归档的需求' : '还没有需求'
  }
  return (
    <div className="req-app">
      {discard && (
        <div className="req-confirm row wrap" role="alertdialog" aria-label="是否放弃更改">
          <strong className="grow">放弃尚未保存的内容？</strong>
          <button
            className="danger"
            onClick={() => {
              if (discard === 'close') close()
              else finish()
            }}
          >
            放弃更改
          </button>
          <button ref={stay} className="primary" onClick={() => confirm(undefined)}>
            继续编辑
          </button>
        </div>
      )}
      <div className="req-top row wrap" inert={!!discard}>
        <small className="grow">
          {project.name} · 项目成员可见{!writable ? ' · 只读' : ''}
        </small>
        {browsing && (
          <>
            <button
              className="icon"
              title="刷新需求"
              aria-label="刷新需求"
              disabled={blocked}
              onClick={() => void refresh()}
            >
              <RefreshCw />
            </button>
            <button
              className="req-outline"
              disabled={busy}
              onClick={() => {
                clear()
                choose('delivery')
              }}
            >
              <Boxes />
              交付工具
            </button>
            {writable && (
              <button className="primary" disabled={blocked || !records} onClick={() => start()}>
                <Plus />
                新建需求
              </button>
            )}
          </>
        )}
      </div>
      {status && (
        <div className="req-note row wrap" role={problem ? 'alert' : 'status'} inert={!!discard}>
          <span className={'grow ' + (problem ? 'danger' : '')}>{status}</span>
          {problem && browsing && (
            <button disabled={blocked} onClick={() => void refresh()}>
              重新读取
            </button>
          )}
          {conflict && mode === 'edit' && (
            <button
              onClick={() => {
                clear()
                edit({ ...fresh(), card: plan.card })
                mark(true)
                notify('已保留为新草稿，保存时将新增一条需求。')
              }}
            >
              保留为新草稿
            </button>
          )}
        </div>
      )}
      {!!records?.skipped && (
        <small className="req-note" role="status">
          有 {records.skipped} 条记录格式不兼容，已保留原文。
        </small>
      )}
      <div
        className={'req-split' + (open ? ' req-open' : '') + (!browsing ? ' req-wide' : '')}
        inert={!!discard}
      >
        {browsing && (
          <div className="req-list">
            <div className="req-search">
              <Search />
              <input
                ref={list}
                autoFocus
                aria-label="搜索需求"
                placeholder="搜索标题、工单或任务"
                type="search"
                value={query}
                onChange={(e) => {
                  filter(e.target.value)
                  select('')
                }}
              />
            </div>
            <div className="row" role="group" aria-label="需求列表筛选">
              <button
                aria-pressed={!archive}
                className={!archive ? 'selected' : ''}
                onClick={() => view(false)}
              >
                需求池 {active}
              </button>
              <button
                aria-pressed={archive}
                className={archive ? 'selected' : ''}
                onClick={() => view(true)}
              >
                已归档 {items.length - active}
              </button>
            </div>
            <div className="req-items">
              {rows.map((entry) => {
                const { card } = entry
                return (
                  <button
                    key={entry.id}
                    className={'req-item' + (entry === current ? ' selected' : '')}
                    aria-pressed={entry === current}
                    onClick={() => pick(entry)}
                    disabled={busy}
                  >
                    <small className="cut">
                      <i />
                      {phases[card.phase]}
                      {card.source && ' · ' + card.source}
                    </small>
                    <strong>{card.title}</strong>
                    <small>
                      {priorities[card.priority]}优先级　
                      {card.tasks.length
                        ? card.tasks.filter((t) => t.done).length +
                          ' / ' +
                          card.tasks.length +
                          ' 项任务'
                        : '暂无任务'}
                    </small>
                  </button>
                )
              })}
              {reading && <p role="status">正在读取项目需求…</p>}
              {!reading && !rows.length && records && <p className="req-empty-list">{empty()}</p>}
            </div>
          </div>
        )}
        <article className="req-pane" ref={main} key={mode + '-' + current?.id}>
          {browsing && !!selected && (
            <button
              className="req-back"
              onClick={() => {
                select('')
                requestAnimationFrame(() => list.current?.focus())
              }}
            >
              <ArrowLeft />
              返回列表
            </button>
          )}
          {mode === 'delivery' ? (
            <Delivery back={finish} />
          ) : !records ? (
            <div className="req-blank">
              <p>{reading ? '正在读取…' : '项目需求暂时不可用'}</p>
              {!reading && <button onClick={() => void refresh()}>重试</button>}
            </div>
          ) : mode === 'edit' ? (
            <Editor
              fresh={!plan.previous}
              card={plan.card}
              disabled={blocked}
              update={(card) => {
                edit({ ...plan, card })
                mark(true)
              }}
              save={(card) => void save({ ...plan, card })}
              cancel={back}
            />
          ) : !current ? (
            <div className="req-blank">
              <ClipboardList size={28} />
              <h3>{empty()}</h3>
              <p>
                {query.trim()
                  ? '试试其他关键词。'
                  : archive
                    ? '归档后可随时恢复。'
                    : writable
                      ? '新建需求，或在对话中核对引用后转为需求。'
                      : '项目成员保存的需求会出现在这里。'}
              </p>
            </div>
          ) : browsing ? (
            <Detail
              card={current.card}
              writable={writable}
              disabled={blocked}
              edit={() => start(current)}
              share={(target) => {
                clear()
                choose(target)
              }}
              save={(card) => void save({ id: current.id, previous: current.revision, card })}
            />
          ) : (
            <Share
              project={project.id}
              entry={current}
              insert={mode === 'draft' ? ctx.services.composer?.insertText : undefined}
              back={back}
              edited={mark}
            />
          )}
        </article>
      </div>
    </div>
  )
}
