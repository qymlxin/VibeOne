import { engineLabels } from '../../../packages/contracts/resource-labels.ts'
export { engineLabels } from '../../../packages/contracts/resource-labels.ts'
import { isGateway, isProcess } from '../../../packages/plugin-sdk/src/runtime.ts'
import {
  gatewayLimits,
  type RuntimeTarget,
  type RuntimeChange,
  type RuntimeVersion as Version,
} from '../../../packages/contracts/runtime.ts'
import { Box, Cable, RefreshCw, Server } from 'lucide-react'
import { useId } from 'react'
import './runtime-target.css'
import { forwardingLabel, RouteChanges } from './gateway-compare.tsx'

const actions = {
  docker: '替换独立容器',
  compose: '仅更新此服务',
  podman: '替换独立容器',
  swarm: '滚动更新副本',
  pm2: '切换版本并重载应用',
  systemd: '切换版本并重启用户服务',
  nginx: '验证配置并平滑重载',
  traefik: '更新动态路由',
  caddy: '校验并重载独立站点',
  haproxy: '校验配置并重载代理',
  supervisor: '切换版本并重启指定程序',
}
function VersionRow({ label, version }: { label: string; version?: Version }) {
  return (
    <div className="runtime-version">
      <span>{label}</span>
      {version ? (
        <div>
          <code>{version.digest.slice(7, 19)}</code>
          {version.traffic && (
            <div className="runtime-pools">
              {version.traffic.map(({ pool, weight }) => (
                <span key={pool}>
                  {pool} <b>{weight}%</b>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <span>待核验</span>
      )}
    </div>
  )
}

function previewStatus(
  gateway: boolean,
  selected?: string,
  change?: RuntimeChange,
  busy?: boolean,
) {
  if (!selected) return '缺少匹配的构建制品。'
  if (busy)
    return gateway
      ? '核对线上标记和各路径上游，接收器请求限时 ' +
          gatewayLimits.workspacePreviewMs / 1000 +
          ' 秒。'
      : '正在读取线上版本与候选制品…'
  if (change) {
    const checked = gateway ? '已核对 ' + (change.current.routes?.length ?? 1) + ' 条路径。' : ''
    return checked + '回退版本已核验，10 分钟内有效。'
  }
  return gateway
    ? '提交前需核验线上路径、响应标记和候选上游。'
    : '提交前需核验线上版本和待发布制品。'
}

export function RuntimeDestination({
  target,
  change,
  selected,
  check,
  busy,
  error,
  rollback = false,
}: {
  target: RuntimeTarget
  change?: RuntimeChange
  selected?: string
  check?: () => void
  busy?: boolean
  error?: string
  rollback?: boolean
}) {
  const key = useId()
  const gateway = isGateway(target.kind)
  const Icon = gateway ? Cable : isProcess(target.kind) ? Server : Box
  const proposed = change?.candidate ?? (selected ? { digest: selected } : undefined)
  return (
    <section className="runtime-target" aria-label="部署目标">
      <header>
        <Icon size={16} aria-hidden />
        <strong>
          {engineLabels[target.kind]} · {target.name}
        </strong>
        <span>{actions[target.kind]}</span>
      </header>
      <div className="runtime-scope">
        {target.scope}
        {change?.current.traffic && ' · ' + forwardingLabel(!!change.current.stripPrefixes?.length)}
      </div>
      <div className="runtime-diff">
        <VersionRow
          label={rollback ? '原发布' : '回退版本'}
          version={rollback ? proposed : change?.current}
        />
        <VersionRow
          label={rollback ? '回滚到' : '发布版本'}
          version={rollback ? change?.current : proposed}
        />
      </div>
      {change?.current.routes && change.candidate.routes && (
        <RouteChanges
          stripPrefixes={change.current.stripPrefixes}
          previous={rollback ? change.candidate.routes : change.current.routes}
          proposed={rollback ? change.current.routes : change.candidate.routes}
          rollback={rollback}
        />
      )}
      {check && (
        <div className="runtime-preview">
          <button
            type="button"
            className="outline small"
            aria-describedby={key}
            disabled={!selected || (!gateway && busy)}
            aria-disabled={(gateway && busy) || undefined}
            aria-busy={(gateway && busy) || undefined}
            onClick={busy ? undefined : check}
          >
            <RefreshCw size={13} aria-hidden />
            {busy ? '正在核验' : change ? '重新核验' : '核验变更'}
          </button>
          <span role="status" className={error ? 'bad' : ''} id={key}>
            {error || previewStatus(gateway, selected, change, busy)}
          </span>
        </div>
      )}
      <details>
        <summary>完整摘要与策略指纹</summary>
        <div>制品包 · {target.package}</div>
        {change && (
          <code>
            {rollback ? '回滚到' : '回退'} · {change.current.digest}
          </code>
        )}
        {proposed && (
          <code>
            {rollback ? '原发布' : '发布'} · {proposed.digest}
          </code>
        )}
        <code>策略 · {target.profile}</code>
      </details>
    </section>
  )
}
