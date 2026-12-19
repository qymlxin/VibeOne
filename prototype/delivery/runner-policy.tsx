import { LockKeyhole } from 'lucide-react'
import './runner-policy.css'

export interface Capacity {
  engines: ('codex' | 'claude')[]
  readOnly: boolean
  day: string
  dailyStarts?: number
  started: number
  reserved: number
}
function remaining(data: Capacity) {
  return data.dailyStarts === undefined
    ? undefined
    : Math.max(0, data.dailyStarts - data.started - data.reserved)
}
export function policyBlock(data: Capacity | undefined, count: number, writes: boolean) {
  if (!data) return ''
  if (data.readOnly && writes) return '项目只允许只读协作，请选择只读角色。'
  const left = remaining(data)
  if (left !== undefined && count > left)
    return '本次需要 ' + count + ' 次，当前仅剩 ' + left + ' 次。请等待预留释放或 UTC 次日再试。'
  return ''
}
export function RunCapacity({
  data,
  count,
  writes = false,
}: {
  data?: Capacity
  count?: number
  writes?: boolean
}) {
  if (!data) return null
  const { started, reserved, dailyStarts: limit } = data
  const left = remaining(data)
  const reason = count ? policyBlock(data, count, writes) : ''
  return (
    <section className="run-capacity" aria-label="项目执行限额">
      <header>
        <strong>角色启动次数{limit ? ' · 上限 ' + limit : ''}</strong>
        <small>{data.day} UTC</small>
      </header>
      {limit && (
        <progress
          value={Math.min(limit, started + reserved)}
          max={limit}
          aria-label="已启动和预留的次数"
        />
      )}
      <div className="capacity-facts">
        <span>
          已启动 <b>{started}</b>
        </span>
        <span>
          预留 <b>{reserved}</b>
        </span>
        <span>
          {left === undefined ? (
            '未设每日上限'
          ) : (
            <>
              剩余 <b>{left}</b>
            </>
          )}
        </span>
      </div>
      <div className="capacity-access">
        {data.readOnly && (
          <strong>
            <LockKeyhole size={13} aria-hidden /> 只读协作
          </strong>
        )}
        {data.engines.length === 1 && (
          <span>仅开放 {data.engines[0] === 'codex' ? 'Codex' : 'Claude Code'}</span>
        )}
        {!!count && !reason && <span>本次需要 {count} 次</span>}
      </div>
      {reason && (
        <div className="capacity-warning" role="status">
          {reason}
        </div>
      )}
      <p>每个角色启动计一次，按 UTC 自然日重置。费用以供应商账单为准。</p>
    </section>
  )
}
