import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Bot, ChevronRight, Check, Sparkles, Square, Network } from 'lucide-react'
import {
  allowed,
  canEditCode,
  engines,
  isActive,
  stageRoles,
  type Engine,
  type Requirement,
  type Role,
  type Run,
  type Task,
  type TaskSuggestion,
  type Member,
} from '../../../packages/contracts/model.ts'
import type { RunSummary } from '../../../packages/contracts/views.ts'
import { useApp, useEndpoint } from './api.ts'
import { engineText, roleText, runText, stagesText, when } from './labels.ts'
import { DefinitionForm, DesignForm, revision } from './forms.tsx'
import { blocked, DesignBody, readyTask, type DetailProps } from './work.tsx'
import { Empty, Form, MemberSelect, Waiting, value, type Close } from './ui.tsx'

const Summary = lazy(() => import('./summary.tsx'))
const rolesInfo: Record<Role, string> = {
  analyst: '梳理业务边界，提出需求草稿和可测的验收标准。',
  architect: '提出系统设计、接口影响、验证步骤与回退建议。',
  designer: '梳理页面层级、交互状态与原型验证步骤。',
  planner: '依据已有方案提出带前置关系的开发任务清单。',
  frontend: '在需求专属检出中修改前端代码。',
  backend: '在需求专属检出中修改后端代码。',
  developer: '在需求专属检出中完成开发任务。',
  reviewer: '复核设计或变更，列出问题和依据，供人工评审。',
  qa: '核对验收证据，提出测试用例，指出尚未验证的场景。',
  sre: '复核发布、观察与回滚计划，提出运维建议。',
}
function permits(me: Member, role: Role) {
  if (canEditCode(role)) return allowed(me, 'developer')
  if (role === 'sre') return allowed(me, 'operator')
  if (role === 'qa' || role === 'reviewer') return allowed(me, 'developer', 'reviewer')
  return allowed(me, 'product', 'developer')
}
const problems: Record<string, string> = {
  sdk_error: '请核对官方 SDK 的授权、额度、网络和服务状态。',
  invalid_output: '结果未通过结构验证，未采纳任何建议。',
  workspace_error: '请管理员检查执行器的检出目录、Git 仓库和权限。',
  timeout: '执行超时，请核查工作区后再发起新任务。',
  credentials: '执行器凭据不可用，请管理员检查配置。',
  interrupted: '执行中断，请核查工作区内的改动。系统不会自动重跑。',
  cancelled: '执行已取消。',
}
export function QueueRun({ item, task, close }: Close & { item: Requirement; task?: Task }) {
  const { ws, apply, go } = useApp()
  const roles = stageRoles[item.stage].filter((role) => permits(ws.member, role))
  const [role, setRole] = useState<Role | undefined>(task?.role ?? roles[0])
  const [selected, choose] = useState<Engine>()
  const engine = selected ?? ws.available[0]
  const online = !!engine && ws.available.includes(engine)
  const tasks = item.tasks.filter(
    (t) => t.role === role && t.status !== 'done' && readyTask(item, t),
  )
  const write = role && canEditCode(role)
  const why = !role
    ? '当前身份在此阶段没有可用角色。'
    : write && !tasks.length
      ? '没有可开始的同角色任务，请核对任务依赖和状态。'
      : role === 'planner' && !item.designs.length
        ? '请先保存一版方案，再请 AI 拆解任务。'
        : ''
  return (
    <Form
      title="发起 AI 协作"
      submit="提交执行"
      close={close}
      disabled={!!why || !online}
      send={async (form, _, key) => {
        if (!role || !engine || !online) throw Error('所选执行器不可用')
        await apply(
          {
            type: 'run.queue',
            ...revision(item),
            role,
            engine,
            taskId: value(form, 'taskId') || undefined,
            instruction: value(form, 'instruction') || undefined,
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
      {role && (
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
          {item.stage === 'development' && tasks.length > 0 && (
            <label>
              关联任务
              <select
                key={role}
                name="taskId"
                defaultValue={task?.role === role ? task.id : undefined}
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
          <label>
            执行引擎
            <select
              name="engine"
              value={engine ?? ''}
              onChange={(e) => choose(e.target.value as Engine)}
            >
              {!engine && <option value="">暂无可用执行器</option>}
              {engines.map((e) => (
                <option key={e} value={e} disabled={!ws.available.includes(e)}>
                  {engineText[e]} · {ws.available.includes(e) ? '可用' : '未连接'}
                </option>
              ))}
            </select>
          </label>
          {!online && (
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
              rows={3}
              placeholder="说明约束、关注点或希望重点检查的内容"
              maxLength={2400}
            />
          </label>
          <div className="note info">
            <strong>{write ? '可修改需求专属检出' : '只读分析'}</strong>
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
      {run.instruction && <p className="text">{run.instruction}</p>}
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
          {result.brief && (
            <>
              <h3>需求草稿 · {result.brief.title}</h3>
              <p className="text">{result.brief.description}</p>
              <ul className="criteria">
                {result.brief.criteria.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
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
              {canPlan && (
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
              {canPlan && (
                <button
                  className="outline"
                  onClick={() =>
                    set(
                      <Form
                        close={close}
                        title="采纳任务计划"
                        submit={'添加 ' + plan.length + ' 项任务'}
                        send={async (form, _, key) => {
                          await apply(
                            {
                              type: 'task.import',
                              ...revision(item),
                              items: plan,
                              owner: value(form, 'owner'),
                            },
                            key,
                          )
                          go('work', item.id, 'tasks')
                        }}
                      >
                        <p>这些任务会追加到现有计划，可在送审前修改负责人和依赖。</p>
                        <Suggestions plan={plan} />
                        <MemberSelect label="初始负责人" />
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
          {result.changes && (
            <details className="foldout">
              <summary>检出中的改动 · {result.changes.length} 个文件</summary>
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
                  title="取消执行"
                  close={close}
                  submit="确认取消"
                  danger
                  send={(_, __, key) => apply({ type: 'run.cancel', id: run.id }, key)}
                >
                  <p>已写入检出的改动会保留，请核对后再继续。</p>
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
      <div className="note">
        <div className="clusters">
          <Network size={16} />
          {engines.map((e) => (
            <span key={e} className={ws.available.includes(e) ? 'good' : 'muted'}>
              {engineText[e]} · {ws.available.includes(e) ? '在线' : '未连接'}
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
