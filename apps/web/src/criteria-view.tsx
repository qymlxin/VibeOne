import { useState, type ReactNode } from 'react'
import { ChevronDown, ArrowUpRight, ListChecks } from 'lucide-react'
import type { Actor } from '../../../packages/contracts/model.ts'
import { ownerLabels } from './owner-labels.ts'
import { taskText } from './labels.ts'
import {
  criteriaMap,
  criterionNumbers,
  lostLinks,
  type CriterionRow,
  type MappedTask,
  type TaskCheckpoint,
} from '../../../packages/contracts/criteria-map.ts'
import './criteria.css'

type Plan = { criteria: string[]; tasks: MappedTask[] }
function Loss({ indices }: { indices: number[] }) {
  if (!indices.length) return null
  return <div className="cm-loss">更改后，标准 {criterionNumbers(indices)} 将没有关联任务。</div>
}
export function RemovalWarning({ criteria, tasks, id }: Plan & { id: string }) {
  return <Loss indices={lostLinks(criteriaMap(criteria, tasks), id, [])} />
}

export function CriterionPicker({ criteria, tasks, task }: Plan & { task?: MappedTask }) {
  const [chosen, set] = useState(task?.criterionIndices ?? [])
  const rows = criteriaMap(criteria, tasks)
  const lost = task ? lostLinks(rows, task.id, chosen) : []
  return (
    <div className="cm-pick">
      <details>
        <summary>
          <ListChecks size={16} aria-hidden />
          <span>
            关联验收标准 <small>可选</small>
          </span>
          <strong aria-live="polite">已选 {chosen.length} 条</strong>
          <ChevronDown size={15} aria-hidden />
        </summary>
        <p>按本任务承担的范围勾选。可以多选，同一标准可以关联多项任务。</p>
        {rows.map((row) => {
          const others = row.tasks.filter((t) => t.id !== task?.id)
          return (
            <label key={row.index} className="cm-choice">
              <input
                type="checkbox"
                name="criterionIndices"
                value={row.index}
                checked={chosen.includes(row.index)}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? [...chosen, row.index]
                      : chosen.filter((i) => i !== row.index),
                  )
                }
              />
              <span>
                <span className="cm-top">
                  <strong>标准 {row.index + 1}</strong>
                  {lost.includes(row.index) ? (
                    <span className="cm-empty">更改后无关联</span>
                  ) : (
                    <small>
                      {others.length ? '其他关联 ' + others.length + ' 项' : '无其他关联任务'}
                    </small>
                  )}
                </span>
                <span className="cm-title">{row.title}</span>
              </span>
            </label>
          )
        })}
      </details>
      <div aria-live="polite">
        <Loss indices={lost} />
      </div>
    </div>
  )
}

export function CoverageCount({
  rows,
  caption = '任务覆盖',
}: {
  rows: CriterionRow[]
  caption?: string
}) {
  const count = rows.filter((r) => r.tasks.length).length
  return (
    <span className="cm-count">
      <strong>{caption}</strong>
      <span>
        {count} / {rows.length} 已关联
      </span>
      {count < rows.length && <span className="cm-empty">未关联 {rows.length - count} 条</span>}
    </span>
  )
}

type Links = {
  members: Actor[]
  locate?: (id: string) => void
  proof?: (checkpoint: TaskCheckpoint) => ReactNode
}
export function CriterionLinks({ row, members, locate, proof }: Links & { row: CriterionRow }) {
  const [open, set] = useState(false)
  const count = row.tasks.length
  if (!count) return <span className="cm-empty">未关联任务</span>
  const completed = row.tasks.filter((t) => t.status === 'done').length
  // Historical rows already include the exact owner ID after the recorded status.
  const people = open
    ? proof
      ? new Map(members.map((m) => [m.id, m.name]))
      : ownerLabels(members)
    : undefined
  return (
    <div className="cm-links">
      <button
        type="button"
        className="link cm-toggle"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        <ChevronDown size={14} aria-hidden />
        <span>
          关联 {count} 项任务 · 已完成 {completed} 项
          <span className="cm-sr">（标准 {row.index + 1}）</span>
        </span>
      </button>
      {open && (
        <ul>
          {row.tasks.map((t) => {
            const text = t.id + ' · ' + t.title
            return (
              <li key={t.id}>
                {locate ? (
                  <button type="button" className="link" onClick={() => locate(t.id)}>
                    {text}
                    <ArrowUpRight size={13} aria-hidden />
                  </button>
                ) : (
                  <strong>{text}</strong>
                )}
                <div className="cm-actor" title={t.owner}>
                  {people?.get(t.owner) ?? t.owner} ·{' '}
                  {t.status === 'waiting' ? '等待前置' : taskText[t.status]}
                  {t.checkpoint && people?.has(t.owner) ? ' · ' + t.owner : ''}
                </div>
                {proof && t.checkpoint && proof(t.checkpoint)}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function CriteriaPanel({
  criteria,
  tasks,
  members,
  locate,
  frozen,
}: Plan & Links & { frozen?: boolean }) {
  const rows = criteriaMap(criteria, tasks)
  const [gaps, filter] = useState(false)
  const partial = rows.some((r) => r.tasks.length) && rows.some((r) => !r.tasks.length)
  const gapsOnly = partial && gaps
  return (
    <details className="cm-panel">
      <summary>
        <ListChecks size={16} aria-hidden />
        <CoverageCount rows={rows} caption={frozen ? '送审时覆盖' : '任务覆盖'} />
        <ChevronDown size={15} aria-hidden />
      </summary>
      <div className="cm-note">
        <span>
          {frozen ? '按送审时的分工和状态展示。' : '关联可选，不影响送审。'}验收仍须逐条实测。
        </span>
        {partial && (
          <button
            type="button"
            className="link"
            data-filtered={gapsOnly || undefined}
            onClick={() => filter(!gapsOnly)}
          >
            {gapsOnly ? '查看全部标准' : '只看未关联'}
          </button>
        )}
      </div>
      {rows
        .filter((row) => !gapsOnly || !row.tasks.length)
        .map((row) => (
          <div className="cm-row" key={row.index}>
            <div className="cm-top">
              <strong>标准 {row.index + 1}</strong>
              <span className="cm-title">{row.title}</span>
            </div>
            <CriterionLinks row={row} members={members} locate={locate} />
          </div>
        ))}
    </details>
  )
}
