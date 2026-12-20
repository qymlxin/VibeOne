import { useId } from 'react'
import { routePrefix } from '../../../packages/contracts/runtime.ts'
import { forwardingLabel } from './gateway-compare.tsx'

export function PrefixChoice({
  prefix,
  enabled = false,
  probe,
  onChange,
}: {
  prefix: string
  enabled?: boolean
  probe?: string
  onChange?: (value: boolean) => void
}) {
  const help = useId()
  const valid = routePrefix.safeParse(prefix).success
  const root = prefix === '/'
  // A portable template never includes the private receiver health path.
  const sample = onChange ? probe : '/42?detail=1'
  const usable =
    valid &&
    sample &&
    (!onChange || (/^\/[a-zA-Z0-9_/-]{0,159}$/.test(sample) && !sample.includes('//')))
  const live = usable ? prefix + sample.slice(1) : ''
  return (
    <div className="gt-forward">
      {onChange ? (
        <label className="connector-choice">
          <input
            type="checkbox"
            aria-describedby={help}
            checked={enabled}
            disabled={!enabled && (!valid || root)}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>转发时移除前缀</span>
        </label>
      ) : (
        <strong>{forwardingLabel(enabled)} · 由接收器策略固定</strong>
      )}
      <small id={help}>
        {!valid
          ? '先填写完整路径，如 /orders/。'
          : root
            ? '根路径只能保留前缀。'
            : !usable
              ? '请填写完整的本机健康路径。'
              : enabled
                ? '上游从根路径提供服务，保留查询参数。'
                : '上游接收完整请求路径。'}
      </small>
      {usable && (
        <div className="gt-example" role="status">
          <div>
            <span>{onChange ? '网关检查' : '网关示例'}</span>
            <code>{live}</code>
          </div>
          <div>
            <span>{onChange ? '上游检查' : '上游示例'}</span>
            <code>{enabled ? sample : live}</code>
          </div>
        </div>
      )}
    </div>
  )
}
