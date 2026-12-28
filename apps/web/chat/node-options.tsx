import { type Space, type OptionalInput, engineName } from './host.ts'
import './node-options.css'

const labels: Record<OptionalInput, string> = { effort: '推理强度', jpeg: 'JPEG 图片' }
function names(items: OptionalInput[]) {
  return items.map((id) => labels[id]).join('、')
}

export function inputWarning(
  online: boolean,
  inputs: Space['inputs'],
  effort: boolean,
  images: boolean,
) {
  const missing: OptionalInput[] = []
  if (effort && (!online || !inputs?.includes('effort'))) missing.push('effort')
  if (images && (!online || !inputs?.includes('jpeg'))) missing.push('jpeg')
  return missing.length
    ? '节点尚未确认支持' + names(missing) + '。消息可先排队，等待支持的节点。'
    : ''
}
export function NodeOptions({ space, stale }: { space?: Space; stale: boolean }) {
  const live = !!space?.engines.length && !stale
  return (
    <section className="node-options" aria-label="执行节点">
      <div className="row between">
        <strong>执行节点</strong>
        <small role="status" className={live ? 'live' : ''}>
          {stale ? '未同步' : !space ? '正在读取…' : live ? '在线' : '离线'}
        </small>
      </div>
      {stale ? (
        <p role="alert">暂时无法确认节点状态。请刷新项目。</p>
      ) : (
        space && (
          <dl>
            <dt>当前 SDK</dt>
            <dd>{live ? space.engines.map((e) => engineName[e]).join('、') : '暂无在线 SDK'}</dd>
            <dt>可选输入</dt>
            <dd>
              {!live
                ? '待节点上线'
                : !space.inputs
                  ? '旧版 Host 未上报'
                  : names(space.inputs) || '仅默认文本'}
            </dd>
          </dl>
        )
      )}
      <small>按最近 45 秒的节点联系状态显示。尚未验证 SDK 认证、模型可用性或计费。</small>
    </section>
  )
}
