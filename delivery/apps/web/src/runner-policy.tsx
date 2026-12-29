import { LockKeyhole } from 'lucide-react'
import './runner-policy.css'
import { MonthlyAllowance } from './monthly.tsx'

import { type Capacity, remaining, policyBlock } from '../../../packages/contracts/capacity.ts'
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
      <MonthlyAllowance data={data} />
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
      <p>
        每个角色启动计一次，
        {data.monthlyStarts
          ? '按 UTC 自然日和自然月分别重置，任一额度不足时暂停新增启动。'
          : '按 UTC 自然日重置。'}
        费用以供应商账单为准。
      </p>
    </section>
  )
}
