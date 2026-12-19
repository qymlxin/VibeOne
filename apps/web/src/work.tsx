import { DesignComparison } from './design-comparison.tsx'
import { compareDesigns, revisionChoices } from './design-differences.ts'
import { ReviewFindings, focusFindings } from './review-findings.tsx'
import { ReplyEntry } from './replies.tsx'
import { CriteriaPanel } from './criteria-view.tsx'
import { criterionNumbers } from '../../../packages/contracts/criteria-map.ts'
import { CurrentRework, ReworkInfo } from './rework.tsx'
import { TaskRecord, MissingTask } from './workload-task.tsx'
import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Circle,
  CircleCheckBig,
  CircleDot,
  ExternalLink,
  MessageSquarePlus,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  allowed,
  needsHandover,
  taskPermissions,
  acceptanceProgress,
  reviewConflict,
  readyTask,
  buildPasses,
  isActive,
  type Task,
  type Decision,
  type AuditEvent,
  type DesignInput,
  type Intake,
} from '../../../packages/contracts/model.ts'
import type { Detail, Page } from '../../../packages/contracts/views.ts'
import type { Relation } from '../../../packages/contracts/links.ts'
import { WorkHandoverButton } from './ownership-view.tsx'
import { IterationLink } from './iteration-link.tsx'
import { AdoptedDraft } from './draft-dialogs.tsx'
import { WecomProof } from './wecom-view.tsx'
import { Provenance } from './ticket-origin.tsx'
import { RelatedPanel, LinkRows } from './follow-view.tsx'
import { ScreenCard, VerifyScreens } from './wire-review.tsx'
import { CheckFields } from './checklist.tsx'
import { AcceptanceByTask, OverviewStandards } from './criteria.tsx'
import { Answer, ScopeQuestions } from './clarifications.tsx'
import { openQuestions } from '../../../packages/contracts/clarifications.ts'
import { Reassign } from './assignment.tsx'
import { BuildPanel } from './build.tsx'
import { Dependencies } from './dependencies.tsx'
import { WithdrawAction } from './withdrawal-view.tsx'
import type { QuestionMenu } from '../../../packages/contracts/feishu-questions.ts'
import { FeedbackView } from './feedback-view.tsx'
import {
  feedbackProviders,
  type Report as FeedbackReport,
  type Receipt,
} from '../../../packages/contracts/feedback.ts'
import { useApp, useEndpoint, request, failure } from './api.ts'
import {
  actionText,
  age,
  roleText,
  taskText,
  sourceText,
  stagesText,
  when,
  type Tab,
} from './labels.ts'
import {
  DefinitionForm,
  DesignForm,
  TaskForm,
  ReviewForm,
  MoveTaskForm,
  SubmitForm,
} from './forms.tsx'
import { MemberName, Icon, Empty, Modal, Form, value, Pager, Waiting, type Close } from './ui.tsx'

export interface DetailProps {
  data: Detail
  stale?: boolean
}
export const blocked = (data: Detail) =>
  data.item.status === 'withdrawn' || data.runs.some(isActive)

export function NextStep({
  data,
  stale,
  viewFindings,
}: {
  data: Detail
  stale?: boolean
  viewFindings: () => void
}) {
  const [submission, preview] = useState<Pick<Detail, 'item' | 'build'>>()
  const { current, ws, go } = useApp()
  const [dialog, set] = useState<ReactNode>()
  const { item } = data,
    stage = item.stage,
    me = ws.member
  const props = { item, close: () => set(null) }
  const visit = (tab: Tab) => go('work', item.id, tab)
  function primary(text: string, action: () => void) {
    return (
      <button className="primary" onClick={action}>
        {text}
        <ArrowRight size={15} />
      </button>
    )
  }
  function next() {
    if (blocked(data)) return current.tab !== 'agents' && primary('查看执行', () => visit('agents'))
    if (stage === 'definition' && allowed(me, 'product')) {
      const next = openQuestions(item.clarifications)[0]
      if (next) return primary('处理澄清', () => set(<Answer {...props} q={next} />))
      return primary('确认需求', () => set(<SubmitForm {...props} />))
    }
    if (stage === 'design' && allowed(me, 'product', 'developer')) {
      if (!item.designs.length || item.designs.at(-1)?.submittedPlan)
        return primary(item.designs.length ? '修订方案' : '编写方案', () =>
          set(<DesignForm {...props} />),
        )
      const design = item.designs.at(-1)!
      if (ws.requirePrototype && !design.screens?.length)
        return primary('添加原型', () => set(<DesignForm {...props} />))
      if (design.screens?.length && design.verification?.verdict !== 'pass')
        return design.verification
          ? primary('修订原型', () => set(<DesignForm {...props} />))
          : primary('验证原型', () => set(<VerifyScreens {...props} />))
      if (!item.tasks.length) return primary('拆解任务', () => set(<TaskForm {...props} />))
      return primary('提交方案', () => preview({ item }))
    }
    if (['review', 'codeReview', 'acceptance'].includes(stage) && allowed(me, 'reviewer')) {
      if (
        stage === 'acceptance' &&
        current.tab !== 'overview' &&
        !acceptanceProgress(item).complete
      )
        return primary('逐条验收', () => visit('overview'))
      return primary(
        stage === 'review' ? '评审方案' : stage === 'codeReview' ? '评审代码' : '记录验收',
        () => set(<ReviewForm {...props} viewFindings={viewFindings} />),
      )
    }
    if (stage === 'development') {
      if (
        allowed(me, 'developer') &&
        item.tasks.length &&
        item.tasks.every((t) => t.status === 'done')
      ) {
        if (!buildPasses(ws.quality, data.build))
          return current.tab === 'tasks' ? (
            <button className="primary" disabled>
              提交代码评审
            </button>
          ) : (
            primary('查看构建', () => visit('tasks'))
          )
        return primary('提交代码评审', () => preview({ item, build: data.build }))
      }
      if (current.tab !== 'tasks') return primary('查看任务', () => visit('tasks'))
    }
    if ((stage === 'release' || stage === 'observation') && current.tab !== 'delivery')
      return primary(stage === 'release' ? '发布计划' : '查看观察', () => visit('delivery'))
    return null
  }
  return (
    <>
      {next()}
      {dialog}
      {submission && (
        <SubmitForm
          {...submission}
          close={() => preview(undefined)}
          stale={stale}
          changed={submission.item.version !== item.version}
        />
      )}
    </>
  )
}

function Feedback({
  id,
  close,
  historyOnly,
}: {
  id: string
  close: () => void
  historyOnly?: boolean
}) {
  const { url, refresh } = useApp()
  const endpoint = url + '/requirements/' + id + '/feedback'
  return (
    <FeedbackView
      historyOnly={historyOnly}
      Modal={Modal}
      close={close}
      load={() => request<FeedbackReport>(endpoint)}
      questions={(source) =>
        request<QuestionMenu>(endpoint + '/questions?source=' + encodeURIComponent(source))
      }
      act={async (input) => {
        try {
          const result = await request<Receipt>(endpoint, input)
          void refresh()
          return result
        } catch (err) {
          throw Error(failure(err) + '，请先刷新记录。')
        }
      }}
    />
  )
}
export function SourceDetails({ entries }: { entries: Intake[] }) {
  return (
    <>
      {entries.map((s) => (
        <section key={s.id} className="record">
          <div className="clusters">
            <strong>
              {sourceText[s.source]} · {s.origin}
            </strong>
            <small>{s.author}</small>
            <time>{when(s.createdAt)}</time>
          </div>
          {s.imported && <Provenance data={s.imported} />}
          {s.wecom && <WecomProof evidence={s.wecom} details />}
          <p className="text">{s.text}</p>
          {s.url && /^https:\/\//i.test(s.url) && (
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              查看来源 <ExternalLink size={13} />
            </a>
          )}
        </section>
      ))}
    </>
  )
}
function TaskIcon({ t }: { t: Task }) {
  const Icon = t.status === 'done' ? CircleCheckBig : t.status === 'doing' ? CircleDot : Circle
  return <Icon size={16} aria-hidden />
}
function Acceptance({ data }: DetailProps) {
  const { item, testPlan } = data
  const { ws, apply } = useApp()
  const [dialog, set] = useState<ReactNode>()
  const conflict = ws.separateReviews && reviewConflict(item, ws.member.id)
  const reviewer = item.status !== 'withdrawn' && allowed(ws.member, 'reviewer')
  function open(criterion: number) {
    const cases = testPlan?.cases.filter((c) => c.criterion === criterion) ?? []
    set(
      <Form
        title={'实测记录 · 标准 ' + (criterion + 1)}
        submit="保存结果"
        close={() => set(null)}
        send={(form, _, key) => {
          const verdict = value(form, 'verdict')
          const evidence = value(form, 'evidence')
          if (verdict !== 'passed' && verdict !== 'failed' && verdict !== 'blocked')
            throw Error('请选择实测结论')
          if (!evidence) throw Error('请填写实测证据')
          return apply(
            {
              type: 'review.check',
              id: item.id,
              version: item.version,
              criterion,
              verdict,
              evidence,
            },
            key,
          )
        }}
      >
        <div className="muted text">
          {item.id} · 送审版本 {item.submittedRevision} · {item.evidence}
        </div>
        <CheckFields criterion={item.criteria[criterion]!} cases={cases} />
      </Form>,
    )
  }
  return (
    <>
      <AcceptanceByTask
        item={item}
        open={reviewer && !conflict && !blocked(data) ? open : undefined}
      />
      {reviewer && conflict ? (
        <p className="warn">本轮需要其他评审人记录实测结果。你可以退回修改。</p>
      ) : reviewer && blocked(data) ? (
        <p className="note">AI 协作结束后可记录实测结果。</p>
      ) : null}
      {dialog}
    </>
  )
}
function RelatedList({ id, close }: Close & { id: string }) {
  const { go } = useApp()
  const [offset, jump] = useState(0)
  const region = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const { data, error, refetch } = useEndpoint<Page<Relation>>(
    '/requirements/' + id + '/links?offset=' + offset,
  )
  useEffect(() => {
    if (!moveFocus.current || (!data && !error)) return
    region.current?.querySelector('button')?.focus()
    moveFocus.current = false
  }, [data, error, offset])
  return (
    <Modal title="关联需求" close={close}>
      <div ref={region}>
        {error || !data ? (
          <Waiting
            error={error}
            retry={() => {
              moveFocus.current = true
              void refetch()
            }}
          />
        ) : data.items.length ? (
          <LinkRows
            items={data.items}
            visit={(target) => {
              close()
              go('work', target, 'overview')
            }}
          />
        ) : (
          <Empty>暂无关联需求</Empty>
        )}
        <Pager
          page={data}
          jump={(page) => {
            moveFocus.current = true
            jump(page)
          }}
        />
      </div>
    </Modal>
  )
}
export function Overview({
  data,
  stale,
  handover,
  withdraw,
}: DetailProps & { handover?: () => void; withdraw?: () => void }) {
  const { item, events, sources } = data
  const withdrawn = item.status === 'withdrawn'
  const { go, ws } = useApp()
  const [dialog, set] = useState<ReactNode>()
  const close = () => set(null)
  const people = new Map<string, string>([[item.owner, '需求负责人']])
  for (const task of item.tasks)
    if (!people.has(task.owner)) people.set(task.owner, roleText[task.role])
  const origin = sources[0],
    visit = (tab: Tab) => go('work', item.id, tab)
  return (
    <div className="overview">
      <h2 className="sr-only">需求概览</h2>
      <article>
        <div className="section-title">
          <h3>需求说明</h3>
          {item.stage === 'definition' && allowed(ws.member, 'product') && !blocked(data) && (
            <button
              className="link"
              onClick={() => set(<DefinitionForm item={item} close={close} />)}
            >
              <Pencil size={14} />
              编辑需求
            </button>
          )}
        </div>
        <p className="text">{item.description}</p>
        {item.stage === 'acceptance' ? (
          <Acceptance data={data} />
        ) : (
          <OverviewStandards item={item} />
        )}
        <ScopeQuestions data={data} />
        <Dependencies data={data} stale={stale} />
        <div className="separator" />
        <div className="section-title">
          <h3>
            开发任务{' '}
            <small>
              {item.tasks.filter((t) => t.status === 'done').length} / {item.tasks.length}
            </small>
          </h3>
          <button className="link" onClick={() => visit('tasks')}>
            全部任务
            <ChevronRight size={14} />
          </button>
        </div>
        {item.tasks.length ? (
          <div className="task-list">
            {item.tasks.slice(0, 6).map((t) => (
              <button className={'task ' + t.status} key={t.id} onClick={() => visit('tasks')}>
                <TaskIcon t={t} />
                <span>{t.title}</span>
                <small>{taskText[t.status]}</small>
                <MemberName id={t.owner} avatarOnly />
              </button>
            ))}
          </div>
        ) : (
          <p className="note">
            {withdrawn ? '没有开发任务。' : '在方案设计阶段添加任务与依赖，评审通过后开始开发。'}
          </p>
        )}
      </article>
      <aside>
        <div className="section-title">
          <h4>协作成员</h4>
          {!withdrawn && handover && item.stage !== 'done' && (
            <WorkHandoverButton label="交接" open={handover} />
          )}
        </div>
        {[...people].map(([id, role]) => (
          <div key={id} className="fact">
            <small>{role}</small>
            <MemberName id={id} />
          </div>
        ))}
        {needsHandover(ws.members, item) && (
          <p className="oh-warning">部分负责人不可用或权限不符。</p>
        )}
        {data.iteration && (
          <IterationLink plan={data.iteration} visit={(id) => go('iterations', id)} />
        )}
        <div className="separator" />
        <div className="section-title">
          <h4>需求来源</h4>
          {allowed(ws.member, 'product') &&
            sources.some((e) => feedbackProviders.some((p) => p === e.source)) && (
              <button
                className="link"
                onClick={() => set(<Feedback id={item.id} historyOnly={withdrawn} close={close} />)}
              >
                {withdrawn ? '回告记录' : '业务反馈'}
              </button>
            )}
        </div>
        {origin ? (
          <button
            className="source"
            onClick={() =>
              set(
                <Modal title="原始消息" close={close}>
                  <SourceDetails entries={sources} />
                </Modal>,
              )
            }
          >
            <span className="source-mark">
              <Send size={16} />
            </span>
            <span>
              {sourceText[origin.source]} · {origin.origin}
              <small>{sources.length} 条关联消息</small>
            </span>
            <ChevronRight size={14} />
          </button>
        ) : (
          <p className="muted">
            {item.createdBy.name} 直接创建 · {when(item.createdAt)}
          </p>
        )}
        {data.replySource && <ReplyEntry key={item.id} scope={item.id} />}
        {data.intakeDraft && (
          <button
            className="link"
            onClick={() => set(<AdoptedDraft id={data.intakeDraft!} close={close} />)}
          >
            查看建单草稿
            <ChevronRight size={14} />
          </button>
        )}
        <RelatedPanel
          items={data.links.items}
          total={data.links.total}
          visit={(target) => go('work', target, 'overview')}
          create={
            !withdrawn && item.stage !== 'definition' && allowed(ws.member, 'product')
              ? () => set(<DefinitionForm origin={item} close={close} />)
              : undefined
          }
          all={() => set(<RelatedList id={item.id} close={close} />)}
        />
        <div className="separator" />
        <h4>最新动态</h4>
        <div className="history">
          {events.slice(0, 4).map((e) => (
            <button key={e.seq} onClick={() => visit('activity')}>
              {e.actor.name} {actionText(e)}
              <small>{age(e.at)}</small>
            </button>
          ))}
        </div>
        {withdraw && !withdrawn && (
          <WithdrawAction
            lock={data.withdrawalLock}
            open={withdraw}
            visit={(lock) =>
              lock === 'feedback'
                ? set(<Feedback id={item.id} close={close} />)
                : visit(lock === 'run' ? 'agents' : 'delivery')
            }
          />
        )}
      </aside>
      {dialog}
    </div>
  )
}
export function DesignBody({ design }: { design: DesignInput }) {
  return (
    <>
      <h3>设计方案</h3>
      <p className="text">{design.solution}</p>
      <h3>原型与验证记录</h3>
      <p className="text">{design.validation}</p>
      <h3>风险与应对</h3>
      <p className="text">{design.risks}</p>
    </>
  )
}
export function Decisions({ entries, item }: { entries: Decision[]; item?: Detail['item'] }) {
  return (
    <>
      {entries
        .slice()
        .reverse()
        .map((d, i) => (
          <section className="record" key={i}>
            <div className="clusters">
              <strong>
                {d.stage === 'rollback'
                  ? '回滚审批'
                  : d.stage === 'release'
                    ? '发布审批'
                    : stagesText[d.stage]}
              </strong>
              <span className={'badge ' + (d.outcome === 'approve' ? 'good' : 'bad')}>
                {d.outcome === 'approve' ? '通过' : '退回'}
              </span>
              {d.designRevision && <small>方案 v{d.designRevision}</small>}
              <small>{d.actor.name}</small>
              <time>{when(d.at)}</time>
            </div>
            <p className="text">{d.reason}</p>
            {d.evidence && <p className="muted text">变更证据 · {d.evidence}</p>}
            {d.acceptance && (
              <details className="foldout">
                <summary>
                  验收明细 · 送审版本 {d.revision} · {d.acceptance.checks.length} 次记录
                </summary>
                <AcceptanceByTask item={item} decision={d} />
              </details>
            )}
            {d.build && (
              <details className="foldout">
                <summary>构建记录 · {d.build.commit.slice(0, 12)}</summary>
                <p className="text">
                  {d.build.name} · {d.build.artifact}
                </p>
              </details>
            )}
            {d.reopened?.length ? (
              item && (d.stage === 'codeReview' || d.stage === 'acceptance') ? (
                <ReworkInfo item={item} entry={d} />
              ) : (
                <p className="muted">重开任务 · {d.reopened.join('、')}</p>
              )
            ) : null}
          </section>
        ))}
    </>
  )
}
export function Planning({
  data,
  target,
  viewed,
  assist,
}: DetailProps & {
  target?: 'findings' | 'history'
  viewed: (shown: undefined) => void
  assist: (instruction: string) => void
}) {
  const { item } = data,
    { ws, go } = useApp()
  const [pick, set] = useState(0),
    [dialog, open] = useState<ReactNode>()
  const active = item.designs.at(-1)
  const picker = useRef<HTMLSelectElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const design = target ? active : (item.designs.find((d) => d.revision === pick) ?? active)
  useEffect(() => {
    if (!target) return
    set(0)
    viewed(undefined)
    if (target === 'findings') focusFindings()
    else {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: 'start' })
    }
  }, [target, viewed])
  const decisions = item.decisions.filter(
    (d) => !d.releaseId && (!d.designRevision || d.designRevision === design?.revision),
  )
  return (
    <article className="subpage">
      <div className="section-title">
        <h2>方案与评审</h2>
        <div className="tools">
          {active && (
            <select
              className="picker"
              ref={picker}
              aria-label="选择方案版本"
              value={design?.revision}
              onChange={(e) => set(Number(e.target.value))}
            >
              {item.designs
                .slice()
                .reverse()
                .map((d) => (
                  <option key={d.revision} value={d.revision}>
                    v{d.revision}
                    {d === active ? ' · 最新' : ''}
                  </option>
                ))}
            </select>
          )}
          {item.stage === 'design' &&
            design === active &&
            active &&
            !blocked(data) &&
            allowed(ws.member, 'developer', 'product') && (
              <button
                className="outline small"
                onClick={() => {
                  set(0)
                  open(<DesignForm item={item} close={() => open(null)} />)
                }}
              >
                <Pencil size={14} />
                修订
              </button>
            )}
        </div>
      </div>
      {item.evidence && design === active && (
        <div className="note info text">
          <strong>变更证据</strong>
          <p>{item.evidence}</p>
        </div>
      )}
      {design ? (
        <>
          <div className="clusters">
            <MemberName id={design.author.id} />
            <time>{when(design.at)}</time>
            <span className="badge">{design.submittedPlan ? '已送审' : '草稿'}</span>
            <button className="link" onClick={() => go('work', item.id, 'tasks')}>
              查看当前任务
              <ChevronRight size={14} />
            </button>
          </div>
          {item.designs.length > 1 && (
            <DesignComparison
              key={item.id + '-comparison-' + design.revision}
              {...revisionChoices(design, item.designs, item.decisions)}
              compare={(revision) =>
                compareDesigns(
                  item.designs.find((d) => d.revision === revision)!,
                  design,
                  ws.members,
                )
              }
              visit={(revision) => {
                set(revision)
                picker.current?.focus()
              }}
            />
          )}
          <ScreenCard
            key={item.id + '-' + design.revision}
            item={item}
            design={design}
            blocked={blocked(data)}
          />
          <DesignBody design={design} />
          {(design.submittedPlan || design === active) && (
            <CriteriaPanel
              key={design.revision}
              criteria={item.criteria}
              tasks={design.submittedPlan ?? item.tasks}
              members={ws.members}
              frozen={!!design.submittedPlan}
              locate={
                design === active && (!design.submittedPlan || item.stage !== 'design')
                  ? (task) => go('work', item.id, 'tasks', task)
                  : undefined
              }
            />
          )}
          {design.submittedPlan && (
            <details className="foldout">
              <summary>送审时的任务计划 · {design.submittedPlan.length}</summary>
              {design.submittedPlan.map((t) => (
                <div key={t.id} className="record">
                  <strong>
                    {t.id} · {t.title}
                  </strong>
                  <p className="muted">
                    {roleText[t.role]} · <MemberName id={t.owner} />
                    {t.dependencies.length ? ' · 前置 ' + t.dependencies.join('、') : ''}
                    {t.criterionIndices?.length
                      ? ' · 标准 ' + criterionNumbers(t.criterionIndices)
                      : ''}
                  </p>
                </div>
              ))}
            </details>
          )}
          {design === active && item.build && <BuildPanel item={item} build={item.build} />}
          <ReviewFindings
            item={item}
            version={design.revision}
            locked={blocked(data)}
            assist={assist}
            select={(n) => {
              set(n)
              picker.current?.focus()
            }}
          />
          <h3 ref={heading} tabIndex={-1}>
            评审记录
          </h3>
          {decisions.length ? (
            <Decisions entries={decisions} item={item} />
          ) : (
            <p className="muted">该版本还没有评审结论。</p>
          )}
        </>
      ) : (
        <Empty>
          {item.status === 'withdrawn'
            ? '没有设计记录。'
            : item.stage === 'definition'
              ? '确认需求后可以编写方案。'
              : '尚未保存设计，提交时需附验证记录与风险说明。'}
        </Empty>
      )}
      {dialog}
    </article>
  )
}

export function Tasks({
  data,
  collaborate,
  review,
}: DetailProps & { collaborate: (task: Task) => void; review: () => void }) {
  const { item } = data,
    { ws, current, go } = useApp()
  const [refocus, focusAgain] = useState(0)
  const openTask = (id: string) => {
    if (current.task === id) focusAgain((n) => n + 1)
    else go('work', item.id, 'tasks', id)
  }
  const [dialog, open] = useState<ReactNode>()
  const canPlan =
    item.stage === 'design' && allowed(ws.member, 'developer', 'product') && !blocked(data)
  const props = { item, close: () => open(null) }
  const newTask = () => open(<TaskForm {...props} />)
  return (
    <article className="subpage">
      <div className="section-title">
        <h2>
          开发任务{' '}
          <small>
            {item.tasks.filter((t) => t.status === 'done').length} / {item.tasks.length}
          </small>
        </h2>
        {canPlan && (
          <button className="outline small" onClick={newTask}>
            <Plus size={15} />
            新建任务
          </button>
        )}
      </div>
      <BuildPanel item={item} build={data.build} />
      {item.stage !== 'definition' && (
        <CriteriaPanel
          criteria={item.criteria}
          tasks={item.tasks}
          members={ws.members}
          locate={openTask}
        />
      )}
      <CurrentRework item={item} openTask={openTask} review={review} />
      {current.task && !item.tasks.some((t) => t.id === current.task) && (
        <MissingTask id={current.task} />
      )}
      {!item.tasks.length ? (
        <Empty>
          {item.status === 'withdrawn'
            ? '没有任务记录。'
            : canPlan
              ? '为每项任务指派角色、成员和前置任务。'
              : '在方案设计阶段拆解任务。'}
        </Empty>
      ) : (
        item.tasks.map((t) => {
          const ready = readyTask(item, t)
          const permitted = allowed(ws.member, ...taskPermissions(t.role))
          const canReassign =
            item.stage === 'development' &&
            t.status !== 'done' &&
            allowed(ws.member, 'developer', 'product') &&
            !blocked(data)
          const canWork = item.stage === 'development' && permitted && !blocked(data)
          const taskProps = { ...props, task: t }
          return (
            <TaskRecord key={t.id} id={t.id} selected={current.task} refocus={refocus}>
              <div className="clusters">
                <span
                  className={
                    'clusters ' +
                    (t.status === 'done' ? 'good' : t.status === 'doing' ? 'blue' : 'muted')
                  }
                >
                  <TaskIcon t={t} />
                  {t.id}
                </span>
                <strong>{t.title}</strong>
                <span className="grow" />
                <span className="badge">{ready ? taskText[t.status] : '等待前置'}</span>
              </div>
              <div className="clusters task-meta">
                <MemberName id={t.owner} />
                <span>{roleText[t.role]}</span>
                {t.criterionIndices?.length ? (
                  <span>标准 {criterionNumbers(t.criterionIndices)}</span>
                ) : null}
                {t.dependencies.length > 0 && (
                  <span className={ready ? '' : 'warn'}>前置 {t.dependencies.join('、')}</span>
                )}
                <span className="grow" />
                {canPlan && (
                  <>
                    <Icon
                      icon={Pencil}
                      label={'编辑 ' + t.id}
                      onClick={() => open(<TaskForm {...taskProps} />)}
                    />
                    <Icon
                      icon={Trash2}
                      label={'移除 ' + t.id}
                      onClick={() => open(<MoveTaskForm {...taskProps} action="remove" />)}
                    />
                  </>
                )}
                {canReassign && (
                  <button
                    type="button"
                    className="link"
                    aria-label={'改派 ' + t.id}
                    onClick={() => open(<Reassign {...taskProps} />)}
                  >
                    改派
                  </button>
                )}
                {canWork && ready && (
                  <div className="tools">
                    {t.status !== 'done' && (
                      <button className="link" onClick={() => collaborate(t)}>
                        <Sparkles size={14} />
                        AI 协作
                      </button>
                    )}
                    {t.status !== 'todo' && (
                      <button
                        className="outline small"
                        onClick={() => open(<MoveTaskForm {...taskProps} action="todo" />)}
                      >
                        重开
                      </button>
                    )}
                    {t.status === 'todo' && (
                      <button
                        className="outline small"
                        onClick={() => open(<MoveTaskForm {...taskProps} action="doing" />)}
                      >
                        开始
                      </button>
                    )}
                    {t.status !== 'done' && (
                      <button
                        className="outline small"
                        onClick={() => open(<MoveTaskForm {...taskProps} action="done" />)}
                      >
                        <Check size={14} />
                        完成
                      </button>
                    )}
                  </div>
                )}
              </div>
              {t.evidence && (
                <p className="muted text">
                  {t.completedBy?.name} · {t.evidence}
                </p>
              )}
            </TaskRecord>
          )
        })
      )}
      {dialog}
    </article>
  )
}
export function Timeline({
  entries,
  showLinks = false,
}: {
  entries: AuditEvent[]
  showLinks?: boolean
}) {
  const { go } = useApp()
  return (
    <div className="timeline">
      {entries.map((e) => (
        <section key={e.seq} className="record">
          <div className="clusters">
            <strong>{e.actor.name}</strong>
            <span>{actionText(e)}</span>
            {showLinks && e.requirement && (
              <button className="link" onClick={() => go('work', e.requirement, 'activity')}>
                {e.requirement}
              </button>
            )}
            <span className="grow" />
            <time title={e.at}>{when(e.at)}</time>
          </div>
          {e.note && <p className="muted text">{e.note}</p>}
          {showLinks && (
            <small>
              #{e.seq} · {e.type} · {e.subject}
            </small>
          )}
        </section>
      ))}
    </div>
  )
}
export function Activity({ data }: DetailProps) {
  const { apply, ws } = useApp(),
    [comment, set] = useState(false)
  return (
    <article className="subpage">
      <div className="section-title">
        <h2>讨论与动态</h2>
        {data.item.status !== 'withdrawn' &&
          allowed(ws.member, 'product', 'developer', 'reviewer', 'operator') && (
            <button className="outline small" onClick={() => set(true)}>
              <MessageSquarePlus size={15} />
              添加评论
            </button>
          )}
      </div>
      {data.comments.length > 0 && (
        <div className="note">
          {data.comments.map((c) => (
            <div className="record" key={c.id}>
              <div className="clusters">
                <strong>{c.actor.name}</strong>
                <time>{when(c.createdAt)}</time>
              </div>
              <p className="text">{c.text}</p>
            </div>
          ))}
        </div>
      )}
      <Timeline entries={data.events} />
      {comment && (
        <Form
          title="添加评论"
          submit="发表评论"
          close={() => set(false)}
          send={(form, _, key) =>
            apply({ type: 'comment.add', id: data.item.id, text: value(form, 'text') }, key)
          }
        >
          <label>
            评论内容
            <textarea name="text" rows={5} required maxLength={2400} />
          </label>
        </Form>
      )}
    </article>
  )
}
