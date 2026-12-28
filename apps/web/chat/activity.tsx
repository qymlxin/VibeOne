import { memo, useEffect, useRef, useState } from 'react'
import { type Turn } from './host.ts'
import './activity.css'

type Step = Turn['steps'][number]
const kinds = { tool: '工具', plan: '计划', notice: '提示' }

export function RunningLabel() {
  const node = useRef<HTMLElement>(null)
  useEffect(() => {
    const label = node.current
    if (!label || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(([entry]) =>
      label.classList.toggle('in-view', !!entry?.isIntersecting),
    )
    observer.observe(label)
    return () => observer.disconnect()
  }, [])
  return (
    <small ref={node} className="highlight running-label">
      执行中
    </small>
  )
}

function elapsed(turn: Turn) {
  const seconds = Math.floor((turn.updatedAt - turn.createdAt) / 1000)
  if (!Number.isSafeInteger(seconds) || seconds < 0) return
  if (seconds < 1) return '不到 1 秒'
  if (seconds < 60) return seconds + ' 秒'
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒'
  return Math.floor(seconds / 3600) + ' 小时 ' + Math.floor((seconds % 3600) / 60) + ' 分'
}

function groupSteps(steps: Step[], start: number) {
  const result: { kind: Step['kind']; index: number; steps: Step[] }[] = []
  for (let index = start; index < steps.length; index++) {
    const step = steps[index]!
    const group = result.at(-1)
    if (group && group.kind === step.kind) group.steps.push(step)
    else result.push({ kind: step.kind, index, steps: [step] })
  }
  return result
}

export const Activity = memo(function Activity({
  turn,
  expanded,
}: {
  turn: Turn
  expanded: boolean
}) {
  const { steps, status } = turn
  const running = status === 'running' || status === 'cancelling'
  const [choice, choose] = useState<boolean>()
  const [all, reveal] = useState(false)
  const open = choice ?? (running || expanded)
  const more = running && steps.length > 3
  const start = more && !all ? steps.length - 3 : 0
  const time = elapsed(turn)
  return (
    <>
      {steps.length > 0 && (
        <details className="step-log" open={open}>
          <summary
            onClick={(e) => {
              e.preventDefault()
              choose(!open)
            }}
          >
            执行步骤 · {steps.length}
            {time && <span>提交至更新 {time}</span>}
          </summary>
          {open && (
            <div className="step-groups">
              {groupSteps(steps, start).map(({ kind, index, steps: items }) =>
                items.length === 1 ? (
                  <div className="step-line" key={index}>
                    <small>{kinds[kind]}</small>
                    {items[0]!.text}
                  </div>
                ) : (
                  <details key={index} open={items.length <= 8 || running} className="step-group">
                    <summary>
                      {kinds[kind]} · {items.length}
                    </summary>
                    {items.map((s, i) => (
                      <div className="step-line" key={i}>
                        {s.text}
                      </div>
                    ))}
                  </details>
                ),
              )}
              {more && (
                <button className="step-more" onClick={() => reveal(!all)}>
                  {all ? '仅看最近三项' : '显示前 ' + start + ' 项'}
                </button>
              )}
            </div>
          )}
        </details>
      )}
      {running && status === 'running' && !turn.answer && (
        <small className="awaiting-text">等待执行节点返回内容</small>
      )}
    </>
  )
})
