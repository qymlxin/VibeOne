import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { bytes } from '../host.ts'
import { issue, limit, phases, priorities, type Requirement } from './model.ts'

type Props = {
  card: Requirement
  fresh: boolean
  disabled: boolean
  update: (card: Requirement) => void
  save: (card: Requirement) => void
  cancel: () => void
}
const fields = [
  ['goal', '业务目标', '希望解决谁的什么问题？'],
  ['acceptance', '验收条件', '逐行写下如何判断完成'],
  ['design', '设计方案', '记录设计约束、原型或方案链接'],
  ['review', '评审记录', '记录疑问、改动与待确认事项'],
] as const

export function Editor({ card, fresh, disabled, update, save, cancel }: Props) {
  const [attempted, check] = useState(false)
  const [batch, setBatch] = useState('')
  const tasks = card.tasks
  const batchItems = batch
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
  const batchBlocked =
    batchItems.length + tasks.length > 64 || batchItems.some((t) => t.length > 300)
  const combined = batchItems.length
    ? { ...card, tasks: [...tasks, ...batchItems.map((text) => ({ text, done: false }))] }
    : card
  const problems = issue(combined)
  const bytesUsed = bytes(JSON.stringify(combined))
  function addTasks() {
    if (!batchItems.length || batchBlocked) return
    update(combined)
    setBatch('')
  }
  function submit() {
    if (disabled) return
    check(true)
    if (!problems) save(combined)
  }
  return (
    <form
      className="req-editor"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault()
          submit()
        } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
    >
      <h3>{fresh ? '新建需求' : '编辑需求'}</h3>
      <fieldset disabled={disabled}>
        <label>
          需求标题
          <input
            autoFocus
            value={card.title}
            maxLength={120}
            placeholder="用一句话描述需求"
            onChange={(e) => update({ ...card, title: e.target.value })}
          />
        </label>
        <div className="req-pair">
          <label>
            阶段
            <select
              value={card.phase}
              onChange={(e) => update({ ...card, phase: e.target.value as Requirement['phase'] })}
            >
              {Object.entries(phases).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            优先级
            <select
              value={card.priority}
              onChange={(e) =>
                update({ ...card, priority: e.target.value as Requirement['priority'] })
              }
            >
              {Object.entries(priorities).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          来源或工单
          <input
            value={card.source}
            maxLength={240}
            placeholder="例如 VO-128、客户反馈"
            onChange={(e) => update({ ...card, source: e.target.value })}
          />
        </label>
        {fields.map(([key, label, placeholder]) => (
          <label key={key}>
            {label}
            <textarea
              value={card[key]}
              rows={key === 'goal' ? 3 : 2}
              placeholder={placeholder}
              onChange={(e) => update({ ...card, [key]: e.target.value })}
            />
          </label>
        ))}
        <h3>
          任务拆解 <small>{tasks.length} / 64</small>
        </h3>
        {tasks.map((task, index) => (
          <div className="row" key={index}>
            <input
              type="checkbox"
              checked={task.done}
              aria-label={'任务完成状态 ' + (index + 1)}
              onChange={() =>
                update({
                  ...card,
                  tasks: tasks.map((t, i) => (index === i ? { ...t, done: !t.done } : t)),
                })
              }
            />
            <input
              aria-label={'任务 ' + (index + 1)}
              value={task.text}
              maxLength={300}
              onChange={(e) =>
                update({
                  ...card,
                  tasks: tasks.map((t, i) => (index === i ? { ...t, text: e.target.value } : t)),
                })
              }
            />
            <button
              type="button"
              className="icon"
              aria-label={'移除任务 ' + (index + 1)}
              onClick={() => update({ ...card, tasks: tasks.filter((_, i) => i !== index) })}
            >
              <X />
            </button>
          </div>
        ))}
        <label>
          添加任务
          <textarea
            rows={2}
            value={batch}
            placeholder="每行一项，可粘贴已核对的拆解结果"
            onChange={(e) => {
              setBatch(e.target.value)
              update(card)
            }}
          />
        </label>
        <button
          type="button"
          className="req-outline"
          disabled={!batchItems.length || batchBlocked}
          onClick={addTasks}
        >
          <Plus />
          加入任务{batchItems.length ? ' · ' + batchItems.length : ''}
        </button>
        {batchBlocked && (
          <small role="alert" className="danger">
            最多 64 项任务，每项最多 300 个字符。
          </small>
        )}
      </fieldset>
      <footer>
        {problems && (attempted || bytesUsed > limit) && (
          <p className="danger" role="alert">
            {problems}
          </p>
        )}
        {!!batchItems.length && !problems && (
          <small>保存时会加入 {batchItems.length} 项任务。</small>
        )}
        <div className="row wrap">
          <small className="grow">{Math.ceil(bytesUsed / 1024)} / 24 KiB</small>
          <button type="button" disabled={disabled} onClick={cancel}>
            取消
          </button>
          <button className="primary" type="submit" title="⌘/Ctrl Enter" disabled={disabled}>
            {disabled ? '正在保存…' : '保存需求'}
          </button>
        </div>
      </footer>
    </form>
  )
}
