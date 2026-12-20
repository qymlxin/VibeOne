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
export function AgentForm({ agent, apply, busy }: { agent?: Agent; apply: Apply; busy: boolean }) {
  const [name, setName] = useState(agent?.name ?? ''),
    [role, setRole] = useState(agent?.role ?? ''),
    [engine, setEngine] = useState<Engine>(agent?.engine ?? 'codex')
  const [confirm, setConfirm] = useState(false)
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
        void apply(
          agent
            ? { type: 'agent.edit', id: agent.id, name: name.trim(), role: role.trim() }
            : { type: 'agent.create', name: name.trim(), role: role.trim(), engine },
        )
      }}
    >
      {!agent && (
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
        <button
          className="primary"
          disabled={busy || !role.trim() || !name.trim() || bytes(name) > 64 || bytes(role) > 2048}
        >
          {agent ? '保存' : '创建成员'}
        </button>
      </div>
    </form>
  )
}
export function Start({
  agents,
  initial,
  apply,
  open,
  busy,
}: {
  agents: Agent[]
  initial: string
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
      <div className="choices">
        {agents.map((a) => (
          <label className="row item" key={a.id}>
            <input
              type="checkbox"
              checked={ids.includes(a.id)}
              disabled={!ids.includes(a.id) && ids.length >= 8}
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
      <div className="actions">
        <small>{bytes(text) > 240 ? '名称超过 240 字节' : ids.length + ' / 8 名成员'}</small>
        <button className="primary" disabled={busy || !ids.length || !text || bytes(text) > 240}>
          {ids.length > 1 ? '创建会话组' : '创建对话'}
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
