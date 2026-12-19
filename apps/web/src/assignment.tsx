import { useState } from 'react'
import {
  allowed,
  taskPermissions,
  type Member,
  type Requirement,
  type Task,
  type TaskRole,
  type TaskSuggestion,
} from '../../../packages/contracts/model.ts'
import { useApp } from './api.ts'
import { roleText } from './labels.ts'
import { Form, MemberName, value, type Close } from './ui.tsx'
import './assignment.css'

export const candidates = (members: Member[], role: TaskRole, exclude?: string) =>
  members.filter((m) => m.id !== exclude && allowed(m, ...taskPermissions(role)))
export function canAssign(members: Member[], plan: TaskSuggestion[]) {
  return plan.every((t) => candidates(members, t.role).length)
}
export function TaskOwner({
  role,
  selected,
  exclude,
  name = 'owner',
  label = '负责人',
}: {
  role: TaskRole
  selected?: string
  exclude?: string
  name?: string
  label?: string
}) {
  const { ws } = useApp()
  const choices = candidates(ws.members, role, exclude)
  const preferred = taskPermissions(role)[0]!
  const initial =
    selected ??
    choices.find((m) => m.roles.includes(preferred))?.id ??
    choices.find((m) => m.id === ws.member.id)?.id ??
    choices[0]?.id
  const [id, choose] = useState(initial)
  const chosen = choices.some((m) => m.id === id) ? id : ''
  return choices.length ? (
    <select
      required
      name={name}
      aria-label={label}
      value={chosen}
      onChange={(e) => choose(e.target.value)}
    >
      {!chosen && (
        <option value="" disabled>
          请重新选择负责人
        </option>
      )}
      {choices.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  ) : (
    <span className="warn owner-error" role="status">
      暂无{exclude ? '其他' : ''}可执行成员，请补充
      {role === 'qa' ? '评审或开发' : role === 'sre' ? '运维或开发' : '开发'}人员。
    </span>
  )
}
export function Assignments({ plan }: { plan: TaskSuggestion[] }) {
  return (
    <div className="owner-grid">
      <h3>任务与负责人</h3>
      <p className="muted">逐项核对分工，送审前仍可修改。</p>
      {plan.map((t, i) => (
        <div className="owner-row" key={i}>
          <div>
            {i + 1}. {t.title}
            <small>
              {roleText[t.role]}
              {t.after.length ? ' · 前置 ' + t.after.map((n) => n + 1).join('、') : ''}
            </small>
          </div>
          <TaskOwner name="owners" label={'任务 ' + (i + 1) + ' 负责人'} role={t.role} />
        </div>
      ))}
    </div>
  )
}
export function Reassign({ item, task, close }: Close & { item: Requirement; task: Task }) {
  const { ws, apply } = useApp()
  const empty = !candidates(ws.members, task.role, task.owner).length
  return (
    <Form
      title={'改派任务 ' + task.id}
      submit="确认改派"
      close={close}
      disabled={empty}
      send={(form, _, key) => {
        const reason = value(form, 'reason')
        if (!reason) throw Error('请填写交接说明')
        return apply(
          {
            type: 'task.reassign',
            id: item.id,
            version: item.version,
            taskId: task.id,
            owner: value(form, 'owner'),
            reason,
          },
          key,
        )
      }}
    >
      <p className="text">{task.title}</p>
      <div className="clusters">
        当前负责人 <MemberName id={task.owner} />
      </div>
      <label>
        新负责人
        <TaskOwner label="新负责人" role={task.role} exclude={task.owner} />
      </label>
      {!empty && (
        <label>
          交接说明
          <textarea
            required
            maxLength={2400}
            name="reason"
            rows={4}
            placeholder="说明改派原因、当前进展和剩余事项"
          />
        </label>
      )}
    </Form>
  )
}
