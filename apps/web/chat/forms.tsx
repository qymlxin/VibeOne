import { useState } from 'react'
import { Avatar } from './avatar.tsx'
import { bytes, engineName, type Agent, type Engine, type Session } from './host.ts'
import type { Apply } from './ui.tsx'
const presets = [
  ['架构师', '澄清业务目标，分析现有模块、接口和风险，先列出方案及取舍。'],
  ['开发工程师', '先检查代码和约束，按已确认方案分步开发并报告验证结果。'],
  ['评审员', '独立审查改动，按影响列出复现步骤、风险和回归测试建议。'],
  ['测试工程师', '整理验收标准，设计覆盖正常、边界和异常路径的测试用例。'],
] as const
export function AgentForm({
  agent,
  seed,
  initialEngine,
  onCreate,
  agents,
  apply,
  busy,
}: {
  agent?: Agent
  seed?: Agent
  initialEngine?: Engine
  onCreate?: (id: string) => void
  agents: Agent[]
  apply: Apply
  busy: boolean
}) {
  const [name, setName] = useState(agent?.name ?? ''),
    [role, setRole] = useState(agent?.role ?? seed?.role ?? ''),
    [engine, setEngine] = useState<Engine>(
      agent?.engine ?? seed?.engine ?? initialEngine ?? 'codex',
    )
  const [confirm, setConfirm] = useState(false)
  const duplicate = agents.some((a) => a.id !== agent?.id && a.name === name.trim())
  const blocked =
    busy || duplicate || !role.trim() || !name.trim() || bytes(name) > 64 || bytes(role) > 2048
  if (confirm && agent)
    return (
      <>
        <p>移除「{agent.name}」？有对话引用的成员无法移除。</p>
        <div className="actions">
          <button onClick={() => setConfirm(false)}>返回</button>
          <button
            className="danger"
            disabled={busy}
            onClick={() => void apply({ type: 'agent.remove', id: agent.id })}
          >
            确认移除
          </button>
        </div>
      </>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (blocked) return
        void apply(
          agent
            ? { type: 'agent.edit', id: agent.id, name: name.trim(), role: role.trim() }
            : { type: 'agent.create', name: name.trim(), role: role.trim(), engine },
          agent ? undefined : onCreate,
        )
      }}
    >
      {seed && (
        <small>
          仅带入「<bdi>{seed.name}</bdi>」的公开职责和引擎。新成员使用独立上下文，不会带入对话记录。
        </small>
      )}
      {!agent && !seed && (
        <div className="row wrap">
          {presets.map(([n, r]) => (
            <button
              className="chip"
              key={n}
              type="button"
              onClick={() => {
                setName(n)
                setRole(r)
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <label>
        成员名称
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如 架构师"
        />
      </label>
      {duplicate && (
        <small role="alert" className="danger">
          项目中已有同名成员。
        </small>
      )}
      <label>
        执行引擎
        <select
          disabled={!!agent}
          value={engine}
          onChange={(e) => setEngine(e.target.value as Engine)}
        >
          <option value="codex">Codex</option>
          <option value="claude">Claude Code</option>
        </select>
      </label>
      <label>
        角色职责
        <textarea required rows={4} value={role} onChange={(e) => setRole(e.target.value)} />
      </label>
      <small>
        名称 {bytes(name)}/64 字节 · 职责 {bytes(role)}/2048 字节。引擎在创建后固定。
      </small>
      <div className="actions">
        {agent && (
          <button type="button" className="danger" onClick={() => setConfirm(true)}>
            移除成员
          </button>
        )}
        <button className="primary" disabled={blocked}>
          {agent ? '保存' : onCreate ? '创建并选择成员' : '创建成员'}
        </button>
      </div>
    </form>
  )
}
function MemberChoices({
  agents,
  ids,
  setIds,
  busy,
}: {
  agents: Agent[]
  ids: string[]
  setIds: (ids: string[]) => void
  busy: boolean
}) {
  return (
    <div className="choices">
      {agents.map((a) => (
        <label className="row item" key={a.id}>
          <input
            type="checkbox"
            checked={ids.includes(a.id)}
            disabled={busy || (!ids.includes(a.id) && ids.length >= 8)}
            onChange={(e) =>
              setIds(e.target.checked ? [...ids, a.id] : ids.filter((id) => id !== a.id))
            }
          />
          <Avatar agent={a} />
          <span className="cut">{a.name}</span>
          <small>
            {ids[0] === a.id ? '首位 · ' : ''}
            {engineName[a.engine]}
          </small>
        </label>
      ))}
    </div>
  )
}
export function Start({
  agents,
  initial,
  blocked = false,
  apply,
  open,
  busy,
}: {
  agents: Agent[]
  initial: string
  blocked?: boolean
  apply: Apply
  open: (id: string) => void
  busy: boolean
}) {
  const [ids, setIds] = useState([initial]),
    [title, setTitle] = useState('')
  const fallback = ids.map((id) => agents.find((a) => a.id === id)?.name).join('、')
  const text = title.trim() || fallback
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (blocked) return
        void apply({ type: 'session.create', title: text, agentIds: ids }, open)
      }}
    >
      <label>
        对话名称
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={fallback || '为对话命名'}
        />
      </label>
      <small>首位成员默认接收消息，可用 @ 切换。各成员独立保留上下文。</small>
      <MemberChoices {...{ agents, ids, setIds, busy }} />
      <div className="actions">
        <small>{bytes(text) > 240 ? '名称超过 240 字节' : ids.length + ' / 8 名成员'}</small>
        <button
          className="primary"
          disabled={busy || blocked || !ids.length || !text || bytes(text) > 240}
        >
          {ids.length > 1 ? '创建会话组' : '创建对话'}
        </button>
      </div>
    </form>
  )
}
const sameMembers = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

export function Roster({
  agents,
  session,
  latest,
  acknowledge,
  apply,
  busy,
}: {
  agents: Agent[]
  session: Session
  latest: Session
  acknowledge: () => void
  apply: Apply
  busy: boolean
}) {
  const [ids, setIds] = useState(session.agentIds)
  const name = (id: string) => agents.find((a) => a.id === id)?.name
  const missing = ids.filter((id) => !name(id))
  const stale = !sameMembers(latest.agentIds, session.agentIds)
  const blocked = latest.active || latest.queued > 0
  const disabled =
    busy ||
    blocked ||
    stale ||
    !ids.length ||
    ids.length > 8 ||
    !!missing.length ||
    sameMembers(ids, session.agentIds)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled)
          void apply({
            type: 'session.members',
            id: session.id,
            previous: session.agentIds,
            agentIds: ids,
          })
      }}
    >
      <strong className="cut">{session.title}</strong>
      <small>选择 1 至 8 名成员。有历史记录的成员需保留，包括已取消的消息。</small>
      <MemberChoices {...{ agents, ids, setIds, busy }} />
      <label>
        默认接收者
        <select
          disabled={busy || !ids.length}
          value={ids[0] ?? ''}
          onChange={(e) => setIds([e.target.value, ...ids.filter((id) => id !== e.target.value)])}
        >
          {!ids.length && <option value="">请先选择成员</option>}
          {ids.map((id) => (
            <option key={id} value={id}>
              {name(id) ?? '已移除的成员'}
            </option>
          ))}
        </select>
      </label>
      {!!missing.length && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setIds(ids.filter((id) => !!name(id)))}
        >
          从选择中移除已离开项目的成员
        </button>
      )}
      {!busy && stale && (
        <>
          <small role="status">
            成员已变化。当前顺序为{latest.agentIds.map(name).join('、')}。请核对后再保存。
          </small>
          <button type="button" onClick={acknowledge}>
            已核对，保留我的选择
          </button>
        </>
      )}
      {blocked && <small>执行或排队中的对话暂时不能调整成员。</small>}
      <div className="actions">
        <small>{ids.length} / 8 名成员</small>
        <button className="primary" disabled={disabled}>
          保存成员
        </button>
      </div>
    </form>
  )
}
export function Rename({
  session,
  apply,
  busy,
}: {
  session: Session
  apply: Apply
  busy: boolean
}) {
  const [title, setTitle] = useState(session.title)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void apply({ type: 'session.rename', id: session.id, title: title.trim() })
      }}
    >
      <label>
        对话名称
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="actions">
        <small>{bytes(title)}/240 字节</small>
        <button disabled={busy || !title.trim() || bytes(title) > 240} className="primary">
          保存
        </button>
      </div>
    </form>
  )
}
