import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import original from '../../../packages/chat-presets/teams.json'
import { bytes, engineName, type Agent, type Engine, type TeamMember } from './host.ts'
import type { Apply } from './ui.tsx'
import './teams.css'

const titles: Record<string, string> = { 'fullstack-squad': '全栈协同', 'dev-test': '研发测试' }
type Row = TeamMember & { key: string }
type Draft = { title: string; members: Row[] }
function row(name = '', role = ''): Row {
  return { key: crypto.randomUUID(), name, role, engine: 'codex' }
}
const invalid = (text: string, limit: number) =>
  !text.trim() || text.includes('\0') || bytes(text) > limit
function issue(entry: Row, draft: Draft, agents: Agent[]) {
  const name = entry.name.trim()
  if (!name || !entry.role.trim()) return '请填写成员名称和角色职责。'
  if (invalid(entry.name, 64) || invalid(entry.role, 2048))
    return '名称上限 64 字节，职责上限 2048 字节。'
  if (draft.members.some((m) => m.key !== entry.key && m.name.trim() === name))
    return '团队内的名称不能重复。'
  if (agents.some((a) => a.name === name)) return '当前项目已有同名成员，请改名或选择已有成员。'
  return ''
}
export default function Teams({
  project,
  agents,
  engines,
  existing,
  apply,
  open,
  busy,
}: {
  project: string
  agents: Agent[]
  engines: Engine[]
  existing: () => void
  apply: Apply
  open: (id: string) => void
  busy: boolean
}) {
  const [items, set] = useState<Draft[]>(() =>
    original.map((preset) => ({
      title: preset.title,
      members: preset.members.map((m) => row(m.name, m.role)),
    })),
  )
  const [index, choose] = useState(0)
  const [review, check] = useState(false)
  const draft = items[index]!
  const { members, title } = draft
  const change = (next: Partial<Draft>) =>
    set(items.map((d, i) => (i === index ? { ...draft, ...next } : d)))
  const patch = (entry: Row, update: Partial<TeamMember>) =>
    change({ members: members.map((m) => (m.key === entry.key ? { ...m, ...update } : m)) })
  function move(i: number, step: number) {
    const next = members.slice()
    next.splice(i + step, 0, ...next.splice(i, 1))
    change({ members: next })
  }
  const blocked = busy || invalid(title, 240) || members.some((m) => issue(m, draft, agents))
  function submit() {
    if (!review || blocked) return
    void apply(
      {
        type: 'team.create',
        title: title.trim(),
        members: members.map((m) => ({
          name: m.name.trim(),
          role: m.role.trim(),
          engine: m.engine,
        })),
      },
      open,
    )
  }
  return (
    <div className="team-editor">
      <small>
        项目 <bdi>{project}</bdi> · 将新建 {members.length} 名成员和一个空会话，不发送消息。
      </small>
      {review ? (
        <strong>
          <bdi>{title}</bdi>
        </strong>
      ) : (
        <>
          <div className="row wrap">
            {original.map((p, i) => (
              <button key={p.id} aria-pressed={i === index} onClick={() => choose(i)}>
                {titles[p.id]}
              </button>
            ))}
            <button onClick={existing}>选择已有成员</button>
          </div>
          <label>
            对话名称
            <input value={title} onChange={(e) => change({ title: e.target.value })} />
          </label>
          {invalid(title, 240) && <small className="danger">请填写 240 字节以内的标题。</small>}
        </>
      )}
      {members.map((m, i) => {
        const problem = issue(m, draft, agents)
        return (
          <section key={m.key}>
            <div className="row">
              <strong className="grow">
                {i + 1}
                {i === 0 ? ' · 默认接收者' : ''}
              </strong>
              {!review && (
                <>
                  <button
                    className="icon"
                    aria-label={'上移角色 ' + (i + 1)}
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    className="icon"
                    aria-label={'下移角色 ' + (i + 1)}
                    disabled={i === members.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    className="icon"
                    aria-label={'移除角色 ' + (i + 1)}
                    disabled={members.length <= 2}
                    onClick={() =>
                      change({ members: members.filter((item) => item.key !== m.key) })
                    }
                  >
                    <X />
                  </button>
                </>
              )}
            </div>
            {review ? (
              <>
                <strong>
                  <bdi>{m.name}</bdi> · {engineName[m.engine]}
                </strong>
                <p>
                  <bdi>{m.role}</bdi>
                </p>
              </>
            ) : (
              <>
                <div className="team-row">
                  <input
                    aria-label={'名称 ' + (i + 1)}
                    placeholder="名称"
                    value={m.name}
                    onChange={(e) => patch(m, { name: e.target.value })}
                  />
                  <select
                    aria-label={'引擎 ' + (i + 1)}
                    value={m.engine}
                    onChange={(e) => patch(m, { engine: e.target.value as Engine })}
                  >
                    <option value="codex">Codex</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  aria-label={'职责 ' + (i + 1)}
                  placeholder="角色职责"
                  value={m.role}
                  onChange={(e) => patch(m, { role: e.target.value })}
                />
              </>
            )}
            {!engines.includes(m.engine) && <small>该引擎当前离线，可创建，稍后执行。</small>}
            {problem && (
              <small role="alert" className="danger">
                {problem}
              </small>
            )}
          </section>
        )
      })}
      {review ? (
        <div key="review" className="actions">
          <button autoFocus disabled={busy} onClick={() => check(false)}>
            返回修改
          </button>
          <button className="primary" disabled={blocked} onClick={submit}>
            {busy ? '创建中…' : '确认创建团队'}
          </button>
        </div>
      ) : (
        <div className="actions">
          <button
            disabled={members.length >= 8}
            onClick={() => change({ members: [...members, row()] })}
          >
            <Plus />
            添加成员
          </button>
          <button className="primary" disabled={blocked} onClick={() => check(true)}>
            核对团队
          </button>
        </div>
      )}
    </div>
  )
}
