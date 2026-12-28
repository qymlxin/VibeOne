import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
import {
  coordinator,
  allowed,
  type AuditEvent,
  type Intake,
} from '../../../packages/contracts/model.ts'
import type { Head } from '../../../packages/contracts/views.ts'
import { useApp, usePage } from '../src/api.ts'
import { actionText, age, navLabels, sourceText, when } from '../src/labels.ts'
import {
  Empty,
  Filters,
  Icon,
  MenuButton,
  MemberName,
  Pager,
  Priority,
  SearchBox,
  Status,
  value,
  Waiting,
} from '../src/ui.tsx'
import { EditorProvider, useDefinition, useEdit, note } from './forms.tsx'
import { RecordView } from './record.tsx'

const filters = {
  work: { active: '进行中', mine: '我负责的', all: '全部' },
  inbox: { pending: '待分拣', linked: '已关联', dismissed: '已忽略' },
  reviews: { reviews: '待我评审' },
  releases: { releases: '发布记录' },
  audit: { all: '项目事件' },
}
const states = { pending: '待分拣', linked: '已关联', dismissed: '已忽略' }
type Row = Head | Intake | AuditEvent
const key = (row: Row) => ('seq' in row ? String(row.seq) : row.id)
function Entry({ row }: { row: Row }) {
  if ('stage' in row)
    return (
      <>
        <div>
          <code>{row.id}</code>
          <time>{age(row.updatedAt)}</time>
        </div>
        <strong>{row.title}</strong>
        <div>
          <Status stage={row.stage} />
          <span className="row">
            <Priority level={row.priority} />
            <MemberName id={row.owner} avatarOnly />
          </span>
        </div>
      </>
    )
  if ('seq' in row)
    return (
      <>
        <div>
          <code>#{row.seq}</code>
          <time>{when(row.at)}</time>
        </div>
        <strong>{actionText(row)}</strong>
        <small>{row.actor.name}</small>
      </>
    )
  return (
    <>
      <div>
        <small>{sourceText[row.source] ?? row.source}</small>
        <time>{age(row.createdAt)}</time>
      </div>
      <strong>{row.text}</strong>
      <small>
        {row.author} · {states[row.state]}
      </small>
    </>
  )
}

function Secondary({ row }: { row: Intake | AuditEvent }) {
  const edit = useEdit()
  const define = useDefinition()
  const { go, ws } = useApp()
  const product = allowed(ws.member, 'product')
  const target = row.requirement
  return (
    <div className="scroll">
      <article className="content">
        {'seq' in row ? (
          <>
            <h1>{actionText(row)}</h1>
            <div className="meta">
              <span>#{row.seq}</span>
              <span>{row.actor.name}</span>
              <span>{when(row.at)}</span>
            </div>
            <div className="separator" />
            <h3>操作对象</h3>
            <code>{row.subject}</code>
            <h3>摘要</h3>
            <p>{row.note}</p>
          </>
        ) : (
          <>
            <h1>{row.author}</h1>
            <div className="meta">
              <span>{states[row.state]}</span>
              <span>{row.origin}</span>
              <span>{when(row.createdAt)}</span>
            </div>
            <div className="separator" />
            <h3>原始内容</h3>
            <p className="cluster-prose">{row.text}</p>
            {row.reason && (
              <>
                <h3>忽略原因</h3>
                <p>{row.reason}</p>
              </>
            )}
            {product && row.state === 'pending' && (
              <div className="cluster-actions">
                <button className="primary" onClick={() => define(undefined, row)}>
                  转为需求
                </button>
                <button
                  className="outline"
                  onClick={() =>
                    edit({
                      title: '忽略收件',
                      submit: '忽略',
                      fields: note('忽略原因'),
                      command: (f) => ({
                        type: 'intake.dismiss',
                        items: [row.id],
                        reason: value(f, 'reason'),
                      }),
                      after: () => go('inbox'),
                    })
                  }
                >
                  忽略
                </button>
              </div>
            )}
            {product && row.state === 'dismissed' && (
              <button
                className="outline"
                onClick={() =>
                  edit({
                    title: '恢复到待分拣',
                    submit: '确认恢复',
                    command: () => ({ type: 'intake.restore', items: [row.id] }),
                    after: () => go('inbox'),
                  })
                }
              >
                恢复
              </button>
            )}
            {!product && row.state === 'pending' && <p>由产品负责人确认并转为需求。</p>}
          </>
        )}
        {target && (
          <div className="cluster-actions">
            <button className="outline" onClick={() => go('work', target)}>
              打开需求 {target}
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </article>
    </div>
  )
}

function Queue() {
  const { current, go, ws, refresh } = useApp()
  const edit = useEdit()
  const define = useDefinition()
  const view = current.view as keyof typeof filters
  const options = filters[view]
  const [scope, select] = useState(Object.keys(options)[0]!)
  const [q, search] = useState('')
  const kind = view === 'audit' ? 'audit' : view === 'inbox' ? 'intake' : 'requirement'
  const result = usePage(kind, scope, q)
  const { data, error, refetch, isFetching } = result
  const selected = current.id ?? (data?.items[0] && key(data.items[0]))
  const active = data?.items.find((v) => key(v) === selected)
  const product = allowed(ws.member, 'product')
  const title = navLabels[view]
  const pane = useRef<HTMLElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (current.id) {
      pane.current?.focus({ preventScroll: true })
    }
  }, [current.id])
  useEffect(() => {
    rows.current?.scrollTo(0, 0)
  }, [data?.offset, q, scope])
  function enter() {
    edit({
      title: '录入收件',
      submit: '保存收件',
      fields: (
        <>
          <label>
            发件人（可选）
            <input name="author" maxLength={180} />
          </label>
          <label>
            来源（可选）
            <input name="origin" maxLength={180} />
          </label>
          {note('原始内容', 'text', '', 12000)}
        </>
      ),
      command: (f) => {
        const author = value(f, 'author'),
          origin = value(f, 'origin')
        return {
          type: 'intake.add',
          text: value(f, 'text'),
          ...(author && { author }),
          ...(origin && { origin }),
        }
      },
      after: () => {
        select('pending')
        search('')
        result.jump(0)
        go('inbox')
      },
    })
  }
  return (
    <>
      <section className="queue" aria-label={title}>
        <div className="queue-head">
          <div className="row">
            <MenuButton />
            <h2>{title}</h2>
            {data && <span className="counter">{data.total}</span>}
            <div className="grow" />
            {view === 'work' && product && (
              <button className="primary" onClick={() => define()}>
                <Plus size={15} />
                新建
              </button>
            )}
            {view === 'inbox' && coordinator(ws.member) && (
              <button className="primary" onClick={enter}>
                <Plus size={15} />
                录入
              </button>
            )}
          </div>
          <SearchBox
            placeholder={
              view === 'inbox' ? '搜索收件' : view === 'audit' ? '搜索审计记录' : undefined
            }
            value={q}
            change={(v) => {
              search(v)
              if (current.id) go(view)
            }}
          />
          <Filters<string>
            options={options}
            value={scope}
            change={(s) => {
              select(s)
              go(view)
            }}
          />
        </div>
        <div className="rows scroll grow" aria-busy={isFetching} ref={rows}>
          {error || !data ? (
            <Waiting error={error} retry={refetch} />
          ) : !data.items.length ? (
            <Empty>暂无匹配记录</Empty>
          ) : (
            data.items.map((row) => (
              <button
                key={key(row)}
                className={'item' + (key(row) === selected ? ' chosen' : '')}
                aria-current={key(row) === selected ? 'true' : undefined}
                onClick={() => go(view, key(row))}
              >
                <Entry row={row} />
              </button>
            ))
          )}
        </div>
        <Pager
          page={data}
          jump={(offset) => {
            result.jump(offset)
            go(view)
          }}
        />
      </section>
      <main ref={pane} tabIndex={-1} className="detail">
        <div className="crumb">
          <span className="mobile">
            <Icon icon={ChevronLeft} label="返回列表" onClick={() => go(view)} />
          </span>
          <span>{title}</span>
          {selected && (
            <>
              <ChevronRight size={14} />
              <code>{selected}</code>
            </>
          )}
          <span className="grow" />
          <Icon icon={RefreshCw} label="刷新项目" onClick={() => void refresh()} />
        </div>
        {kind === 'requirement' && selected ? (
          <RecordView key={selected} id={selected} />
        ) : error || !data ? (
          <Waiting error={error} retry={refetch} />
        ) : active && !('stage' in active) ? (
          <Secondary key={key(active)} row={active} />
        ) : (
          <Empty>{current.id ? '该条记录已不在当前队列' : '暂无匹配记录'}</Empty>
        )}
      </main>
    </>
  )
}
export function Board() {
  return (
    <EditorProvider>
      <Queue />
    </EditorProvider>
  )
}
