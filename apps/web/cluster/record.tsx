import { useEffect, useRef } from 'react'
import { Check, ChevronRight, MessageSquare, Pencil, Plus } from 'lucide-react'
import {
  allowed,
  stages,
  coordinator,
  type Requirement,
  type Stage,
} from '../../../packages/contracts/model.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import { useApp, useEndpoint } from '../src/api.ts'
import { actionText, stagesText, when, type Tab } from '../src/labels.ts'
import { MemberName, Priority, Status, Waiting, Empty, value } from '../src/ui.tsx'
import { useVisibleTab } from '../src/visible-tab.ts'
import { note, revision, useDefinition, useEdit } from './forms.tsx'
import { Panels } from './extensions.tsx'
import { Plan } from './plan.tsx'
import { Review, Delivery } from './decisions.tsx'

const steps: [string, string, Tab][] = [
  ['需求', '需求', 'overview'],
  ['设计', '设计', 'design'],
  ['方案评审', '评审', 'tasks'],
  ['开发', '开发', 'design'],
  ['代码评审', '复审', 'tasks'],
  ['验收', '验收', 'tasks'],
  ['发布', '发布', 'delivery'],
  ['观察', '观察', 'delivery'],
]
const tabs: [Tab, string][] = [
  ['overview', '概览'],
  ['design', '方案与任务'],
  ['tasks', '评审'],
  ['delivery', '发布'],
  ['activity', '动态'],
]
function target(stage: Stage): Tab {
  return steps[stages.indexOf(stage)]?.[2] ?? 'delivery'
}

function Overview({
  item,
  sources,
  visit,
}: {
  item: Requirement
  sources: Detail['sources']
  visit: (tab: Tab) => void
}) {
  const { ws, sessionRevision } = useApp()
  const edit = useEdit()
  const define = useDefinition()
  const product = allowed(ws.member, 'product')
  return (
    <div className="overview">
      <div>
        <h3>需求说明</h3>
        <p className="cluster-prose">{item.description}</p>
        <h3>验收标准</h3>
        <ol className="criteria">
          {item.criteria.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ol>
        <div className="separator" />
        {item.stage === 'definition' ? (
          product ? (
            <div className="cluster-actions">
              <button
                className="primary"
                onClick={() =>
                  edit({
                    title: '确认需求',
                    submit: '确认并进入设计',
                    fields: <p>确认后，当前范围和验收标准将冻结，进入方案设计。</p>,
                    command: () => ({ type: 'requirement.confirm', ...revision(item) }),
                    after: () => visit('design'),
                  })
                }
              >
                确认需求
              </button>
              <button className="outline" onClick={() => define(item)}>
                <Pencil size={14} />
                修改需求
              </button>
            </div>
          ) : (
            <p>等待产品负责人确认需求。</p>
          )
        ) : (
          <button className="outline" onClick={() => visit(target(item.stage))}>
            {item.stage === 'done' ? '查看交付记录' : '进入' + stagesText[item.stage]}
            <ChevronRight size={14} />
          </button>
        )}
        {sources.length > 0 && (
          <>
            <div className="separator" />
            <h3>原始收件</h3>
            {sources.map((source) => (
              <div className="cluster-entry" key={source.id}>
                <small>
                  {source.author} · {source.origin} · {when(source.createdAt)}
                </small>
                <p className="cluster-prose">{source.text}</p>
              </div>
            ))}
          </>
        )}
      </div>
      <aside>
        <h4>需求信息</h4>
        <div className="fact">
          <small>负责人</small>
          <MemberName id={item.owner} />
        </div>
        <div className="fact">
          <small>创建者</small>
          <span>{item.createdBy.name}</span>
        </div>
        <div className="fact">
          <small>截止日</small>
          <span>{item.due || '尚未设置'}</span>
        </div>
        <div className="fact">
          <small>最近更新</small>
          <time>{when(item.updatedAt)}</time>
        </div>
        <div className="separator" />
        <Panels
          project={ws.project.id}
          member={ws.member}
          sessionRevision={sessionRevision!}
          item={item}
        />
      </aside>
    </div>
  )
}

function History({ item, events, comments }: Pick<Detail, 'item' | 'events' | 'comments'>) {
  const { ws } = useApp()
  const edit = useEdit()
  return (
    <div className="cluster-sheet">
      <div className="section-title">
        <h3>
          讨论 <small>{comments.length}</small>
        </h3>
        {coordinator(ws.member) && (
          <button
            className="outline"
            onClick={() =>
              edit({
                title: '添加评论',
                submit: '发表评论',
                fields: note('评论内容', 'text'),
                command: (f) => ({ type: 'comment.add', id: item.id, text: value(f, 'text') }),
              })
            }
          >
            <Plus size={14} />
            添加评论
          </button>
        )}
      </div>
      {!comments.length && <small>暂无评论</small>}
      {comments.map((c) => (
        <div className="cluster-entry" key={c.id}>
          <small>
            {c.actor.name} · {when(c.createdAt)}
          </small>
          <p className="cluster-prose">{c.text}</p>
        </div>
      ))}
      <div className="separator" />
      <h3>需求动态</h3>
      {events.map((e) => (
        <div className="cluster-entry" key={e.seq}>
          <strong>{actionText(e)}</strong>{' '}
          <small>
            {e.actor.name} · {when(e.at)}
          </small>
          <p>{e.note}</p>
        </div>
      ))}
    </div>
  )
}

export function RecordView({ id }: { id: string }) {
  const { current, go } = useApp()
  const { data, error, refetch } = useEndpoint<
    Pick<Detail, 'item' | 'events' | 'comments' | 'sources'>
  >('/requirements/' + encodeURIComponent(id))
  const title = useRef<HTMLHeadingElement>(null)
  const tab =
    !current.id && data && current.view !== 'work'
      ? target(data.item.stage)
      : tabs.some(([name]) => name === current.tab)
        ? current.tab
        : 'overview'
  const row = useVisibleTab(tab)
  useEffect(() => {
    if (data?.item.id && current.id) title.current?.focus({ preventScroll: true })
  }, [data?.item.id, current.id])
  if (!data || error) return <Waiting error={error} retry={refetch} />
  const { item } = data
  if (item.id !== id) return <Empty>未找到对应需求</Empty>
  const visit = (where: Tab) => go(current.view, id, where)
  const index = stages.indexOf(item.stage)
  return (
    <div className="scroll">
      <article className="content">
        <h1 ref={title} tabIndex={-1}>
          {item.title}
        </h1>
        <div className="meta">
          <Status stage={item.stage} />
          <span>
            <MemberName id={item.owner} />
          </span>
          <Priority level={item.priority} />
          <span>修订 {item.version}</span>
          <span>
            <button aria-label="查看评论" onClick={() => visit('activity')}>
              <MessageSquare size={14} />
              {data.comments.length}
            </button>
          </span>
        </div>
        <div className="rail" aria-label="需求阶段">
          {steps.map(([label, short, destination], i) => (
            <button
              key={label}
              aria-current={i === index ? 'step' : undefined}
              className={i < index ? 'past' : i === index ? 'current' : ''}
              title={label}
              onClick={() => visit(destination)}
            >
              <i aria-hidden="true">{i < index ? <Check size={12} /> : i + 1}</i>
              <span className="full-label">{label}</span>
              <span className="short-label">{short}</span>
            </button>
          ))}
        </div>
        <div className="tabs" ref={row}>
          {tabs.map(([name, label]) => (
            <button
              key={name}
              aria-pressed={name === tab}
              className={name === tab ? 'selected' : ''}
              onClick={() => visit(name)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'overview' ? (
          <Overview item={item} sources={data.sources} visit={visit} />
        ) : tab === 'design' ? (
          <Plan item={item} visit={visit} />
        ) : tab === 'tasks' ? (
          <Review item={item} visit={visit} />
        ) : tab === 'delivery' ? (
          <Delivery item={item} visit={visit} />
        ) : (
          <History {...data} />
        )}
      </article>
    </div>
  )
}
