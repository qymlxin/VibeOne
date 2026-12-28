import {
  AdoptProposal,
  SequenceView,
  suggested,
  sequenceRoles,
  trackNames,
  rolesInfo,
} from './sequence.tsx'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Bot, ChevronRight, Check, Sparkles, Square, Network } from 'lucide-react'
import {
  allowed,
  canEditCode,
  engines,
  isActive,
  readyTask,
  stageRoles,
  type Engine,
  type Requirement,
  type Role,
  type Run,
  type Task,
  type TaskSuggestion,
  type Member,
} from '../../../packages/contracts/model.ts'
import type { RunSummary, Detail } from '../../../packages/contracts/views.ts'
import { useApp, useEndpoint } from './api.ts'
import { RunCapacity } from './runner-policy.tsx'
import { policyBlock } from '../../../packages/contracts/capacity.ts'
import { engineText, roleText, runText, stagesText, when } from './labels.ts'
import { DefinitionForm, DesignForm, revision } from './forms.tsx'
import { TestCases } from './checklist.tsx'
import { FlowPreview } from './wireflow.tsx'
import { blocked, DesignBody, type DetailProps } from './work.tsx'
import { Assignments, canAssign } from './assignment.tsx'
import { Empty, Form, Waiting, value, type Close } from './ui.tsx'
import type { IncidentAnalysis } from '../../../packages/contracts/incident-review.ts'
import { AnalysisEvidence, AnalysisPreview } from './incident-analysis.tsx'
import { SharedSummary, RuntimeChoice } from './telemetry.tsx'
import { CheckoutReview } from './checkpoint.tsx'

const Summary = lazy(() => import('./summary.tsx'))
function permits(me: Member, role: Role) {
  if (canEditCode(role)) return allowed(me, 'developer')
  if (role === 'sre') return allowed(me, 'operator')
  if (role === 'qa' || role === 'reviewer') return allowed(me, 'developer', 'reviewer')
  return allowed(me, 'product', 'developer')
}
const problems: Record<string, string> = {
  sdk_error: '请核对官方 SDK 的授权、额度、网络和服务状态。',
  policy_changed: '项目执行策略已变化，请核对引擎、只读限制和剩余次数。',
  assignment_changed: '权限、依赖、需求或事件版本已变化，请核对后重新发起。',
  invalid_output: '结果未通过结构验证，未采纳任何建议。',
  checkout_changed: '检出已变化，协作已停止。请在执行器核对文件，再决定是否重新发起。',
  workspace_error: '请管理员检查执行器的检出目录、Git 仓库和权限。',
  timeout: '执行超时，请核查工作区后再发起新任务。',
  credentials: '执行器凭据不可用，请管理员检查配置。',
  restored: '数据库已恢复。请先核对检出，再决定是否发起新的执行。',
  interrupted: '执行中断，请核查工作区内的改动。系统不会自动重跑。',
  cancelled: '执行已取消。',
}
export function QueueRun({
  item,
  task,
  close,
  runtime,
  instruction,
  analysis,
}: Close & {
  item: Requirement
  task?: Task
  runtime?: Detail['runtime']
  instruction?: string
  analysis?: {
    snapshot: IncidentAnalysis
    back: () => void
    blocked?: string
    focus: () => HTMLElement | null
  }
}) {
  const [reloading, loading] = useState(false)
  const { ws, apply, go } = useApp()
  const roles = stageRoles[item.stage].filter(
    (role) => permits(ws.member, role) && (!analysis || role === 'sre'),
  )
  const [single, setRole] = useState<Role | undefined>(
    task?.role ??
      roles.find(
        (role) =>
          !canEditCode(role) ||
          item.tasks.some((t) => t.role === role && t.status !== 'done' && readyTask(item, t)),
      ) ??
      roles[0],
  )
  const [multiple, setMultiple] = useState(false)
  const [selectedTask, pickTask] = useState(task?.id)
  const track = analysis ? undefined : suggested(item, ws.member)
  const options = item.tasks.filter(
    (t) => canEditCode(t.role) && t.status !== 'done' && readyTask(item, t),
  )
  const target = options.find((t) => t.id === selectedTask) ?? options[0]
  const sequence = multiple && track ? sequenceRoles(track, target?.role) : undefined
  const role = sequence?.[0] ?? single
  const [engine, choose] = useState<Engine | undefined>(ws.available[0])
  const online = !!engine && ws.available.includes(engine)
  const tasks = sequence
    ? options
    : item.tasks.filter((t) => t.role === role && t.status !== 'done' && readyTask(item, t))
  const write = role && canEditCode(role)
  const count = sequence?.length ?? 1
  const restricted = policyBlock(ws.capacity, count, !!write)
  const why =
    analysis?.blocked ??
    (!role
      ? '当前身份在此阶段没有可用角色。'
      : write && !tasks.length
        ? '没有可开始的同角色任务，请核对任务依赖和状态。'
        : role === 'planner' && !item.designs.length
          ? '请先保存一版方案，再请 AI 拆解任务。'
          : '')
  return (
    <Form
      title={analysis ? 'SRE 只读分析' : '发起 AI 协作'}
      focusAfterClose={analysis?.focus}
      back={analysis?.back}
      wide={!!analysis}
      submit={sequence ? '开始 ' + sequence.length + ' 步协作' : '提交执行'}
      close={close}
      disabled={!!why || !!restricted || !online || (role === 'sre' && reloading)}
      send={async (form, _, key) => {
        if (restricted) throw Error(restricted)
        if (!role || !engine || !online) throw Error('所选执行器不可用')
        const command = {
          ...revision(item),
          engine,
          taskId: analysis ? undefined : value(form, 'taskId') || undefined,
          instruction: value(form, 'instruction') || undefined,
        }
        await apply(
          sequence && track
            ? { type: 'run.sequence', track, ...command }
            : {
                type: 'run.queue',
                role,
                ...command,
                incident: analysis ? revision(analysis.snapshot) : undefined,
                runtime:
                  !analysis && role === 'sre' ? value(form, 'runtime') || undefined : undefined,
              },
          key,
        )
        go('work', item.id, 'agents')
      }}
    >
      <div className="note">
        <strong>
          {item.id} · {item.title}
        </strong>
        <p>
          {stagesText[item.stage]} · 需求版本 {item.version}
        </p>
      </div>
      {analysis && (
        <AnalysisPreview summary={analysis.snapshot.summary} version={analysis.snapshot.version} />
      )}
      {role && (
        <>
          {track && (
            <label>
              协作方式
              <select
                name="mode"
                value={sequence ? 'sequence' : 'single'}
                onChange={(e) => setMultiple(e.target.value === 'sequence')}
              >
                <option value="single">单角色</option>
                <option value="sequence">
                  {trackNames[track]} · {sequenceRoles(track).length} 步
                </option>
              </select>
            </label>
          )}
          {analysis ? null : sequence ? (
            <>
              <SequenceView roles={sequence} />
              <div className="sequence-note">
                使用同一引擎依次执行 {sequence.length}{' '}
                次，前一步的结果交给下一角色。每步可能产生费用，失败或取消后停止。
              </div>
            </>
          ) : (
            <>
              <label>
                协作角色
                <select value={role} name="role" onChange={(e) => setRole(e.target.value as Role)}>
                  {roles.map((r) => (
                    <option value={r} key={r}>
                      {roleText[r]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted">{rolesInfo[role]}</p>
            </>
          )}
          {!analysis && item.stage === 'development' && tasks.length > 0 && (
            <label>
              关联任务
              <select
                key={sequence ? 'track' : role}
                name="taskId"
                defaultValue={sequence ? target?.id : task?.role === role ? task.id : undefined}
                onChange={(e) => pickTask(e.target.value)}
                required={write}
              >
                {!write && <option value="">整个需求</option>}
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id} · {t.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!analysis && role === 'sre' && runtime && (
            <RuntimeChoice initial={runtime} item={item} loading={loading} />
          )}
          <label>
            执行引擎
            <select
              name="engine"
              value={engine ?? ''}
              onChange={(e) => choose(e.target.value as Engine)}
            >
              {!engine && (
                <option value="" disabled>
                  {ws.available.length ? '请选择引擎' : '暂无可用执行器'}
                </option>
              )}
              {engines.map((e) => (
                <option key={e} value={e} disabled={!ws.available.includes(e)}>
                  {engineText[e]} ·{' '}
                  {ws.capacity && !ws.capacity.engines.includes(e)
                    ? '项目未开放'
                    : ws.available.includes(e)
                      ? '可用'
                      : '未连接'}
                </option>
              ))}
            </select>
          </label>
          <RunCapacity data={ws.capacity} count={count} writes={!!write} />
          {!online && !ws.available.length && (
            <div className="note">
              <p>需要为该项目启动带有官方 SDK 凭据的执行器。</p>
              <button
                type="button"
                className="link"
                onClick={() => {
                  close()
                  go('integrations')
                }}
              >
                查看集成状态
                <ChevronRight size={14} />
              </button>
            </div>
          )}
          <label>
            补充要求（可选）
            <textarea
              name="instruction"
              defaultValue={instruction}
              rows={3}
              placeholder="说明约束、关注点或希望重点检查的内容"
              maxLength={2400}
            />
          </label>
          <div className="note info">
            <strong>
              {write
                ? ws.capacity?.readOnly
                  ? '此项目禁止编辑检出'
                  : '可修改需求专属检出'
                : '只读分析'}
            </strong>
            <p>
              所选 SDK 将接收需求、方案、任务、近期评审及执行摘要
              {role === 'sre' ? '和发布计划' : ''}，并能读取项目检出。请勿填写密钥或敏感信息。
            </p>
            <p>执行可能产生供应商费用。结果由成员核对，评审、任务完成与发布仍需人工操作。</p>
          </div>
        </>
      )}
      {why && <p className="warn">{why}</p>}
    </Form>
  )
}
function Suggestions({ plan }: { plan: TaskSuggestion[] }) {
  return (
    <div>
      {plan.map((t, i) => (
        <div className="record" key={i}>
          <strong>
            {i + 1}. {t.title}
          </strong>
          <p className="muted">
            {roleText[t.role]}
            {t.after.length ? ' · 依赖第 ' + t.after.map((n) => n + 1).join('、') + ' 项' : ''}
          </p>
        </div>
      ))}
    </div>
  )
}
export function Evidence({ run, data }: { run: Run } & DetailProps) {
  const { apply, ws, go } = useApp()
  const [dialog, set] = useState<ReactNode>()
  const close = () => set(null),
    { item } = data
  const result = run.result
  const current = run.revision === item.version
  const canAdopt = current && !blocked(data)
  const canPlan = canAdopt && item.stage === 'design' && allowed(ws.member, 'product', 'developer')
  const plan = result?.plan
  return (
    <div className="run-body">
      <div className="muted">
        {run.requester.name} 发起 · 需求版本 {run.revision} · {when(run.createdAt)}
      </div>
      {run.sequence && (
        <>
          <h3>
            {trackNames[run.sequence.track]} · 第 {run.sequence.previous.length + 1} 步
          </h3>
          <SequenceView roles={run.sequence.roles} run={run} />
          {run.sequence.stopped && <p className="warn">后续协作已停止 · {run.sequence.stopped}</p>}
          {!isActive(run) && run.status !== 'succeeded' && (
            <p className="muted">本次协作已停止，已完成步骤的结果仍可回查。</p>
          )}
        </>
      )}
      {run.instruction && <p className="text">{run.instruction}</p>}
      {run.incident && (
        <AnalysisEvidence
          summary={run.incident.summary}
          version={run.incident.version}
          stale={
            !current ||
            data.incidents.find((i) => i.id === run.incident?.id)?.version !== run.incident.version
          }
          visit={() => go('incidents', run.incident!.id)}
        />
      )}
      {run.runtime && <SharedSummary data={run.runtime} />}
      {run.error && (
        <p className="error">
          {problems[run.error] ?? '请检查执行器状态。'} · {run.error}
        </p>
      )}
      {!!run.steps.length && (
        <details className="foldout" open={isActive(run)}>
          <summary>执行步骤 · 最近 {run.steps.length} 条</summary>
          {run.steps.map((s, i) => (
            <div key={i} className="record clusters">
              <time>{when(s.at)}</time>
              <code>{s.tag}</code> {s.text}
            </div>
          ))}
        </details>
      )}
      {result && (
        <>
          <h3>执行摘要</h3>
          <Suspense fallback={<p className="text">{result.summary}</p>}>
            <Summary text={result.summary} />
          </Suspense>
          {result.usage && (
            <p className="muted">
              输入 {result.usage.input.toLocaleString()} · 输出{' '}
              {result.usage.output.toLocaleString()} tokens
            </p>
          )}
          {!current && (plan || result.brief || result.design) && (
            <p className="note">需求版本已变化，此次建议仅供回查。</p>
          )}
          {result.cases && (
            <>
              <h3>测试用例 · {result.cases.length}</h3>
              <p className="muted">以下为测试建议，需人工执行并单独记录结果。</p>
              <TestCases cases={result.cases} />
            </>
          )}
          {result.brief && (
            <>
              <h3>需求草稿 · {result.brief.title}</h3>
              <p className="text">{result.brief.description}</p>
              <ul className="criteria">
                {result.brief.criteria.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
              {!!result.brief.questions?.length && (
                <>
                  <h3>建议澄清</h3>
                  <ul className="criteria">
                    {result.brief.questions.map((q, i) => (
                      <li className="text" key={i}>
                        {q}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {canAdopt && item.stage === 'definition' && allowed(ws.member, 'product') && (
                <button
                  className="outline list-actions"
                  onClick={() =>
                    set(<DefinitionForm close={close} item={item} initial={result.brief} />)
                  }
                >
                  核对需求草稿
                </button>
              )}
            </>
          )}
          {result.design && (
            <>
              <DesignBody design={result.design} />
              {!!result.design.screens?.length && (
                <details className="foldout">
                  <summary>预览 AI 页面草稿</summary>
                  <FlowPreview screens={result.design.screens} />
                </details>
              )}
              {canPlan && !run.sequence && (
                <button
                  className="outline"
                  onClick={() =>
                    set(<DesignForm close={close} item={item} initial={result.design} />)
                  }
                >
                  核对并保存方案
                </button>
              )}
            </>
          )}
          {plan && (
            <>
              <h3>计划建议</h3>
              <Suggestions plan={plan} />
              {canPlan && run.sequence?.track === 'proposal' && (
                <button
                  className="outline"
                  onClick={() => set(<AdoptProposal item={item} close={close} run={run} />)}
                >
                  <Check size={15} />
                  核对方案和任务
                </button>
              )}
              {canPlan && !run.sequence && (
                <button
                  className="outline"
                  onClick={() =>
                    set(
                      <Form
                        close={close}
                        title="采纳任务计划"
                        disabled={!canAssign(ws.members, plan)}
                        submit={'添加 ' + plan.length + ' 项任务'}
                        send={async (form, _, key) => {
                          await apply(
                            {
                              type: 'task.import',
                              ...revision(item),
                              items: plan,
                              owners: form.getAll('owners').map(String),
                            },
                            key,
                          )
                          go('work', item.id, 'tasks')
                        }}
                      >
                        <p>这些任务会追加到现有计划，可在送审前修改负责人和依赖。</p>
                        <Assignments plan={plan} />
                      </Form>,
                    )
                  }
                >
                  <Check size={15} />
                  核对并添加任务
                </button>
              )}
            </>
          )}
          {result.checkpoint && (
            <CheckoutReview
              key={run.id}
              requirement={run.requirement}
              record={result.checkpoint}
              target={ws.quality?.merge}
              listed={result.changes?.length ?? 0}
            />
          )}
          {!!result.changes?.length && (
            <details className="foldout">
              <summary>已列文件 · {result.changes.length}</summary>
              {result.changes.map((path, i) => (
                <div key={i}>
                  <code>{path}</code>
                </div>
              ))}
              {result.diff ? (
                <pre>{result.diff}</pre>
              ) : (
                <p className="muted">未共享补丁内容，请在执行器检出中核对改动。</p>
              )}
            </details>
          )}
        </>
      )}
      {isActive(run) &&
        run.status !== 'cancelling' &&
        (run.requester.id === ws.member.id || allowed(ws.member, 'admin')) && (
          <button
            className="outline list-actions"
            onClick={() =>
              set(
                <Form
                  title={run.sequence ? '取消协作流程' : '取消执行'}
                  close={close}
                  submit="确认取消"
                  danger
                  send={(_, __, key) => apply({ type: 'run.cancel', id: run.id }, key)}
                >
                  <p>
                    {run.sequence ? '后续角色将停止接手。' : ''}
                    已写入检出的改动会保留，请核对后再继续。
                  </p>
                </Form>,
              )
            }
          >
            <Square size={13} />
            取消执行
          </button>
        )}
      {dialog}
    </div>
  )
}
export function RunLine({ run }: { run: RunSummary }) {
  return (
    <>
      <Bot size={18} />
      <strong>{roleText[run.role]}</strong>
      {run.sequence && (
        <small>
          {trackNames[run.sequence.track]} · {run.sequence.previous.length + 1}/
          {run.sequence.roles.length}
        </small>
      )}
      <small>
        {engineText[run.engine]}
        {run.taskId ? ' · ' + run.taskId : ''}
      </small>
      <span className="grow" />
      <time>{when(run.createdAt)}</time>
      <span
        className={
          'badge ' +
          (isActive(run)
            ? 'blue'
            : run.status === 'succeeded'
              ? 'good'
              : run.status === 'cancelled'
                ? ''
                : 'bad')
        }
      >
        {runText[run.status]}
      </span>
    </>
  )
}
export function Agents({ data, queue }: DetailProps & { queue: () => void }) {
  const { ws, go } = useApp()
  const [choice, pick] = useState<string>()
  const selected = choice ?? data.runs[0]?.id
  const active = data.runs.find((r) => r.id === selected)
  const query = useEndpoint<Run>(
    active ? '/runs/' + active.id : '',
    active && isActive(active) ? 2200 : undefined,
  )
  return (
    <article className="subpage">
      <div className="section-title">
        <h2>AI 协作</h2>
        {!blocked(data) && stageRoles[data.item.stage].some((r) => permits(ws.member, r)) && (
          <button
            className="outline small"
            onClick={() => {
              pick(undefined)
              queue()
            }}
          >
            <Sparkles size={15} />
            发起 AI 协作
          </button>
        )}
      </div>
      {data.item.status !== 'withdrawn' && (
        <div className="note">
          <div className="clusters">
            <Network size={16} />
            {engines.map((e) => (
              <span key={e} className={ws.available.includes(e) ? 'good' : 'muted'}>
                {engineText[e]} ·{' '}
                {ws.capacity && !ws.capacity.engines.includes(e)
                  ? '项目未开放'
                  : ws.available.includes(e)
                    ? '在线'
                    : '未连接'}
              </span>
            ))}
            <span className="grow" />
            <button className="link" onClick={() => go('integrations')}>
              集成状态
              <ChevronRight size={14} />
            </button>
          </div>
          <p>
            {!ws.available.length
              ? '请管理员启动项目执行器。当前可以手工推进需求。'
              : '创建执行后会冻结上下文，运行期间暂停工作流变更。'}
          </p>
        </div>
      )}
      {!data.runs.length && <Empty>此需求尚无执行记录。</Empty>}
      {data.runs.map((r) => (
        <section key={r.id}>
          <button
            className="wide-row"
            aria-expanded={r.id === selected}
            onClick={() => pick(r.id === selected ? '' : r.id)}
          >
            <RunLine run={r} />
            <ChevronRight className={r.id === selected ? 'turn' : ''} size={15} />
          </button>
          {r.id === selected &&
            (query.data ? (
              <Evidence run={query.data} data={data} />
            ) : (
              <Waiting error={query.error} retry={query.refetch} />
            ))}
        </section>
      ))}
    </article>
  )
}
