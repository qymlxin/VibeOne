import { type Capacity, remainingMonth } from '../../../packages/contracts/capacity.ts'
export function MonthlyAllowance({ data }: { data: Capacity }) {
  const { monthlyStarts: limit, monthStarted: started, reserved } = data
  if (limit === undefined || started === undefined) return null
  return (
    <>
      <header style={{ marginTop: 12 }}>
        <strong>每月上限 {limit}</strong>
        <small>{data.day.slice(0, 7)} UTC</small>
      </header>
      <progress
        value={Math.min(limit, started + reserved)}
        max={limit}
        aria-label="本月已启动和预留的次数"
      />
      <div className="capacity-facts">
        <span>
          已启动 <b>{started}</b>
        </span>
        <span>
          预留 <b>{reserved}</b>
        </span>
        <span>
          剩余 <b>{remainingMonth(data)}</b>
        </span>
      </div>
    </>
  )
}
