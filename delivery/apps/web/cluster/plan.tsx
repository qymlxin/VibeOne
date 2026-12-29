import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CheckCircle2,
  CircleDashed,
  CircleDot,
  LockKeyhole,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  allowed,
  canTake,
  taskRoles,
  type Requirement,
  type Task,
  type TaskRole,
} from '../../../packages/contracts/model.ts'
import { useApp, failure } from '../src/api.ts'
import { MemberName, Icon, Waiting, value } from '../src/ui.tsx'
import { roleText, taskText, when, type Tab } from '../src/labels.ts'
import { ownerLabels } from '../src/owner-labels.ts'
import { type Planner, createPlanner } from './core.ts'
import { line, note, useEdit, revision } from './forms.tsx'

function preview(plan: Planner, item: Requirement, task: Task | undefined, dependencies: string[]) {
  const proposed = { id: task?.id ?? 'new-task', dependencies, status: 'todo' as const }
  return plan(
    task ? item.tasks.map((t) => (t.id === task.id ? proposed : t)) : [...item.tasks, proposed],
  )
}
function TaskFields({ plan, item, task }: { plan: Planner; item: Requirement; task?: Task }) {
  const { ws } = useApp()
  const [role, change] = useState<TaskRole>(task?.role ?? 'developer')
  const [deps, select] = useState(task?.dependencies ?? [])
  const eligible = ws.members.filter((m) => canTake(m, role))
  const names = ownerLabels(ws.members)
  let summary
  let error
  try {
    summary = preview(plan, item, task, deps)
  } catch (e) {
    error = failure(e)
  }
  return (
    <>
      {line('任务名称', 'title', task?.title)}
      <div className="cluster-pair">
        <label>
          职责
          <select name="role" value={role} onChange={(e) => change(e.target.value as TaskRole)}>
            {taskRoles.map((r) => (
              <option key={r} value={r}>
                {roleText[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          负责人
          <select key={role} name="owner" defaultValue={task?.owner ?? ws.member.id} required>
            {!eligible.length && <option value="">暂无具备权限的成员</option>}
            {eligible.map((m) => (
              <option key={m.id} value={m.id}>
                {names.get(m.id)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="cluster-checks">
        <legend>前置任务</legend>
        {!item.tasks.some((t) => t.id !== task?.id) && <small>没有可选的前置任务</small>}
        {item.tasks
          .filter((t) => t.id !== task?.id)
          .map((t) => (
            <label key={t.id}>
              <input
                type="checkbox"
                name="dependencies"
                value={t.id}
                checked={deps.includes(t.id)}
                onChange={(e) =>
                  select(e.target.checked ? [...deps, t.id] : deps.filter((id) => id !== t.id))
                }
              />
              {t.title}
            </label>
          ))}
      </fieldset>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : (
        <p role="status">
          保存后可开始 {summary?.ready} 项，等待依赖 {summary?.waiting} 项。
        </p>
      )}
      <fieldset className="cluster-checks">
        <legend>关联验收标准</legend>
        {item.criteria.map((c, i) => (
          <label key={i}>
            <input
              type="checkbox"
              name="criterionIndices"
              value={i}
              defaultChecked={task?.criterionIndices?.includes(i)}
            />
            {c}
          </label>
        ))}
      </fieldset>
    </>
  )
}

function Tasks({
  plan,
  item,
  visit,
}: {
  plan: Planner
  item: Requirement
  visit: (tab: Tab) => void
}) {
  const edit = useEdit()
  const {
    ws: { member },
  } = useApp()
  const editable = item.stage === 'design' && allowed(member, 'product', 'developer')
  const rev = revision(item)
  const design = item.designs.at(-1)
  let progress
  try {
    progress = plan(item.tasks)
  } catch (e) {
    return (
      <p className="error" role="alert">
        {failure(e)}
      </p>
    )
  }
  function taskForm(task?: Task) {
    edit({
      title: task ? '修改任务' : '添加任务',
      submit: '保存任务',
      fields: <TaskFields task={task} plan={plan} item={item} />,
      command: (f) => {
        const dependencies = f.getAll('dependencies').map(String)
        preview(plan, item, task, dependencies)
        return {
          type: 'task.save',
          ...rev,
          ...(task && { taskId: task.id }),
          value: {
            title: value(f, 'title'),
            role: value(f, 'role') as TaskRole,
            owner: value(f, 'owner'),
            dependencies,
            criterionIndices: f.getAll('criterionIndices').map(Number),
          },
        }
      },
    })
  }
  const submitPlan = editable && design && !design.submittedPlan && item.tasks.length > 0
  const submitCode =
    item.stage === 'development' &&
    allowed(member, 'developer') &&
    item.tasks.length > 0 &&
    progress.done === item.tasks.length
  return (
    <>
      <div className="cluster-title">
        <h3>任务拆解</h3>
        {editable && (
          <button
            className="outline"
            disabled={item.tasks.length >= 100}
            onClick={() => taskForm()}
          >
            <Plus size={14} />
            添加任务
          </button>
        )}
      </div>
      <div className="cluster-stats" aria-label="任务状态">
        <span>
          可开始 <b>{progress.ready}</b>
        </span>
        <span>
          等待依赖 <b>{progress.waiting}</b>
        </span>
        <span>
          进行中 <b>{progress.doing}</b>
        </span>
        <span>
          已完成{' '}
          <b>
            {progress.done} / {item.tasks.length}
          </b>
        </span>
      </div>
      {item.tasks.length > 0 ? (
        <div className="task-list">
          {item.tasks.map((t) => {
            const ready = progress.canStart.has(t.id)
            const done = t.status === 'done'
            const doing = t.status === 'doing'
            const Symbol = done
              ? CheckCircle2
              : doing
                ? CircleDot
                : ready
                  ? CircleDashed
                  : LockKeyhole
            const work = item.stage === 'development' && canTake(member, t.role)
            return (
              <section className="cluster-task" key={t.id}>
                <div className="cluster-title">
                  <strong>
                    <Symbol size={15} />
                    {t.title}
                  </strong>
                  <small>
                    {done ? '已完成' : doing ? '进行中' : ready ? '可开始' : '等待依赖'}
                  </small>
                </div>
                <div className="row">
                  <small>{roleText[t.role]}</small>
                  <MemberName id={t.owner} />
                  <div className="grow" />
                  {editable && (
                    <>
                      <Icon
                        icon={Pencil}
                        label={'修改任务 ' + t.title}
                        onClick={() => taskForm(t)}
                      />
                      <Icon
                        icon={Trash2}
                        label={'删除任务 ' + t.title}
                        onClick={() =>
                          edit({
                            title: '删除任务',
                            danger: true,
                            submit: '确认删除',
                            fields: <p>{t.title}</p>,
                            command: () => ({ type: 'task.remove', ...rev, taskId: t.id }),
                          })
                        }
                      />
                    </>
                  )}
                  {work && ready && (
                    <button
                      className="outline small"
                      onClick={() =>
                        edit({
                          title: '开始任务',
                          submit: '确认开始',
                          fields: <p>{t.title}</p>,
                          command: () => ({
                            type: 'task.move',
                            ...rev,
                            taskId: t.id,
                            status: 'doing',
                          }),
                        })
                      }
                    >
                      开始
                    </button>
                  )}
                  {work && doing && (
                    <button
                      className="outline small"
                      onClick={() =>
                        edit({
                          title: '完成任务',
                          submit: '确认完成',
                          fields: note('完成证据', 'evidence'),
                          command: (f) => ({
                            type: 'task.move',
                            ...rev,
                            taskId: t.id,
                            status: 'done',
                            evidence: value(f, 'evidence'),
                          }),
                        })
                      }
                    >
                      完成
                    </button>
                  )}
                </div>
                {t.dependencies.length > 0 && (
                  <p>
                    前置 ·{' '}
                    {t.dependencies
                      .map((id) => item.tasks.find((dep) => dep.id === id)?.title)
                      .join('、')}
                  </p>
                )}
                {t.criterionIndices?.length ? (
                  <p>标准 · {t.criterionIndices.map((i) => i + 1).join('、')}</p>
                ) : null}
                {t.evidence && <p>证据 · {t.evidence}</p>}
              </section>
            )
          })}
        </div>
      ) : (
        <p>尚未拆解任务。</p>
      )}
      {editable && (!design || design.submittedPlan) && <p>请保存新版方案后再送审。</p>}
      {editable && !item.tasks.length && <p>至少添加一项任务后可提交方案评审。</p>}
      {item.stage === 'development' &&
        progress.done === item.tasks.length &&
        !allowed(member, 'developer') && <p>等待开发人员提交代码评审。</p>}
      {item.stage === 'design' && !editable && <p>等待产品或开发人员完善方案与任务。</p>}
      {(submitPlan || submitCode) && (
        <div className="cluster-actions">
          <button
            className="primary"
            onClick={() =>
              edit({
                title: submitCode ? '提交代码评审' : '提交方案评审',
                submit: '确认送审',
                fields: submitCode ? (
                  note('变更证据', 'evidence')
                ) : (
                  <p>本轮方案和 {item.tasks.length} 项任务将冻结，交由独立评审人审核。</p>
                ),
                command: (f) => ({
                  type: 'review.submit',
                  ...rev,
                  ...(submitCode && { evidence: value(f, 'evidence') }),
                }),
                after: () => visit('tasks'),
              })
            }
          >
            {submitCode ? '提交代码评审' : '提交方案评审'}
          </button>
        </div>
      )}
    </>
  )
}

export function Plan({ item, visit }: { item: Requirement; visit: (tab: Tab) => void }) {
  const { ws } = useApp()
  const {
    data: plan,
    refetch,
    error,
  } = useQuery({ queryKey: ['cluster-planner'], queryFn: createPlanner, staleTime: Infinity })
  const edit = useEdit()
  const editable = item.stage === 'design' && allowed(ws.member, 'product', 'developer')
  const last = item.designs.at(-1)
  return (
    <div className="cluster-sheet">
      <div className="cluster-title">
        <h3>处理方案 {last && <small>v{last.revision}</small>}</h3>
        {editable && (
          <button
            className="outline"
            onClick={() =>
              edit({
                title: last ? '修订方案' : '编写方案',
                submit: '保存方案',
                fields: (
                  <>
                    {note('解决方案', 'solution', last?.solution, 12000)}
                    {note('验证方式', 'validation', last?.validation, 12000)}
                    {note('风险与对策', 'risks', last?.risks, 12000)}
                  </>
                ),
                command: (f) => ({
                  type: 'design.save',
                  ...revision(item),
                  value: {
                    solution: value(f, 'solution'),
                    validation: value(f, 'validation'),
                    risks: value(f, 'risks'),
                  },
                }),
              })
            }
          >
            <Pencil size={14} />
            {last ? '修订方案' : '编写方案'}
          </button>
        )}
      </div>
      {last ? (
        <>
          <p className="cluster-prose">{last.solution}</p>
          <h3>验证方式</h3>
          <p className="cluster-prose">{last.validation}</p>
          <h3>风险与对策</h3>
          <p className="cluster-prose">{last.risks}</p>
          <small>
            {last.author.name} · {when(last.at)}
          </small>
          {item.designs.length > 1 && (
            <details>
              <summary>历史版本</summary>
              {item.designs
                .slice(0, -1)
                .reverse()
                .map((d) => (
                  <div key={d.revision} className="cluster-entry">
                    <strong>
                      v{d.revision} · {d.author.name}
                    </strong>
                    <p>{d.solution}</p>
                    <p>验证 · {d.validation}</p>
                    <p>风险 · {d.risks}</p>
                  </div>
                ))}
            </details>
          )}
        </>
      ) : (
        <p>尚未保存方案。</p>
      )}
      <div className="separator" />
      {plan ? (
        <Tasks item={item} visit={visit} plan={plan} />
      ) : (
        <>
          <Waiting
            error={error ? Error('任务依赖内核未加载，暂时无法变更任务。') : null}
            retry={refetch}
          />
          {item.tasks.map((t) => (
            <p key={t.id}>
              {t.title} · {taskText[t.status]}
            </p>
          ))}
        </>
      )}
    </div>
  )
}
