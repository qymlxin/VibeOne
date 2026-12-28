import { useState } from 'react'
import { Avatar } from './avatar.tsx'
import { type Agent, type Engine, type Effort, engineName } from './host.ts'
import { Sheet } from './ui.tsx'
import './dispatch.css'

export const effortLabels = { low: '低', medium: '中', high: '高' } as const
export function EffortSelect({
  effort,
  onChange,
}: {
  effort?: Effort
  onChange: (effort?: Effort) => void
}) {
  return (
    <select
      className="effort"
      aria-label="推理强度"
      title="推理强度 · 按此对话草稿设置"
      value={effort ?? ''}
      onChange={(e) => onChange((e.target.value || undefined) as Effort | undefined)}
    >
      <option value="">默认</option>
      {Object.entries(effortLabels).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  )
}

type ChooseProps = {
  agents: Agent[]
  ids: string[]
  engines: Engine[]
  busy: boolean
  capacity: number
  close: () => void
  choose: (ids: string[]) => void
}
export function Recipients({ agents, ids, engines, busy, capacity, close, choose }: ChooseProps) {
  const [selected, update] = useState(ids.filter((id) => agents.some((a) => a.id === id)))
  const valid = selected.every((id) => agents.some((a) => a.id === id))
  return (
    <Sheet title="选择接收者" close={close} busy={busy}>
      <small>按勾选顺序排队。每位成员用自己的对话上下文独立回复，仍可能操作相同的工作目录。</small>
      <div className="choices dispatch-list">
        {agents.map((agent) => {
          const i = selected.indexOf(agent.id)
          return (
            <label className="row item" key={agent.id}>
              <input
                type="checkbox"
                checked={i >= 0}
                onChange={(e) =>
                  update(
                    e.target.checked
                      ? [...selected, agent.id]
                      : selected.filter((id) => id !== agent.id),
                  )
                }
              />
              <Avatar agent={agent} />
              <span className="grow dispatch-name">{agent.name}</span>
              <small>
                {engineName[agent.engine]}
                {engines.includes(agent.engine) ? '' : ' · 离线'}
              </small>
              {i >= 0 && <small className="highlight">{i + 1}</small>}
            </label>
          )
        })}
      </div>
      {!valid && <p role="alert">会话成员已变化，请关闭后重新选择。</p>}
      <div className="actions wrap">
        <small>
          {selected.length} 位 · 队列剩余 {capacity} 位
        </small>
        <button
          className="primary"
          disabled={busy || !valid || !selected.length}
          onClick={() => choose(selected)}
        >
          应用选择
        </button>
      </div>
    </Sheet>
  )
}

type ConfirmProps = {
  agents: Agent[]
  engines: Engine[]
  text: string
  effort?: Effort
  images: number
  warning?: string
  busy: boolean
  valid: boolean
  close: () => void
  send: () => void
}

export function ConfirmDispatch({
  agents,
  engines,
  text,
  effort,
  images,
  warning,
  busy,
  valid,
  close,
  send,
}: ConfirmProps) {
  return (
    <Sheet title="确认指派" close={close} busy={busy}>
      <small>
        同一内容会分别发送给以下成员，每人独立执行一轮，可能分别计费。执行时可能使用同一工作目录。
      </small>
      <div className="choices dispatch-list">
        {agents.map((a, i) => (
          <div key={a.id} className="row item">
            <small>{i + 1}</small>
            <Avatar agent={a} />
            <strong className="grow dispatch-name" title={a.name}>
              {a.name}
            </strong>
            <small>
              {engineName[a.engine]}
              {engines.includes(a.engine) ? '' : ' · 离线'}
            </small>
          </div>
        ))}
      </div>
      <small>
        推理强度 {effort ? effortLabels[effort] : '默认'} · 图片 {images} 张
      </small>
      {warning && (
        <small className="node-warning" role="status">
          {warning}
        </small>
      )}
      <div tabIndex={0} className="outgoing-text">
        {text}
      </div>
      {!valid && !busy && <p role="alert">会话或队列状态已变化，请返回核对。</p>}
      <div className="actions wrap">
        <button disabled={busy} onClick={close}>
          返回修改
        </button>
        <button className="primary" disabled={busy || !valid} onClick={send}>
          确认并排队
        </button>
      </div>
    </Sheet>
  )
}
