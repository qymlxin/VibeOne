import { comparison } from '../../../packages/contracts/gateway-diff.ts'
import type { TrafficPath } from '../../../packages/contracts/runtime.ts'
import './gateway-view.css'
export function forwardingLabel(enabled?: boolean) {
  return enabled ? '移除前缀' : '保留前缀'
}
export function PoolLabels({ route }: { route: TrafficPath }) {
  return (
    <span className="gt-pools">
      {route.traffic.map(({ pool, weight }) => (
        <span key={pool}>
          {pool} <b>{weight}%</b>
        </span>
      ))}
    </span>
  )
}
export function RouteChanges({
  previous,
  proposed,
  rollback = false,
  local = false,
  stripPrefixes,
}: {
  previous: TrafficPath[]
  proposed: TrafficPath[]
  rollback?: boolean
  local?: boolean
  stripPrefixes?: string[]
}) {
  const changes = comparison(previous, proposed)
  return (
    <section className="gt-changes" aria-label={rollback ? '路由回滚对比' : '路由变更对比'}>
      <div className="gt-count">
        <strong>{rollback ? '回滚分流' : '分流对比'}</strong>
        <span>
          {changes.filter((c) => c.changed).length} / {changes.length} 条路径有变化
        </span>
      </div>
      {changes.map(({ row, before, changed }) => (
        <div key={row.prefix} className="gt-change">
          <div>
            <code>{row.prefix}</code>
            <span className={changed ? 'gt-accent' : ''}>
              {changed ? '调整权重' : '保持权重'} ·{' '}
              {forwardingLabel(stripPrefixes?.includes(row.prefix))}
            </span>
          </div>
          {before && changed && (
            <div>
              <span>{local ? '参照' : rollback ? '原发布' : '当前'}</span>
              <PoolLabels route={before} />
            </div>
          )}
          <div>
            <span>{!changed ? '分流' : rollback ? '回滚到' : '候选'}</span>
            <PoolLabels route={row} />
          </div>
        </div>
      ))}
    </section>
  )
}
