import { matchesRuntime } from '../plugin-sdk/src/runtime.ts'
import type { TrafficTemplate } from './gateway-rules.ts'
import { comparison, selectedPrefixes } from './gateway-diff.ts'
import { manualState, type Asset } from './topology.ts'
import type { Environment, Probe } from './model.ts'

// Advisory check against data already available to the operator. Never perform a
// live read or treat a local template as authority for a deployment.
export function assessTraffic(
  source: TrafficTemplate,
  environments: Pick<Environment, 'id' | 'runtime' | 'runtimeResource'>[],
  resources: Pick<Asset, 'id' | 'latest' | 'manual'>[],
  now = Date.now(),
) {
  const bound = environments.find((r) => r.id === source.environment)
  if (!bound) return { blocked: false, message: '目标尚未登记，本次仅核对模板。' }
  if (!matchesRuntime(bound.runtime, source.target))
    return { blocked: true, message: '此环境的部署目标或策略已变化，请重新导出模板。' }
  const asset = resources.find((r) => r.id === bound.runtimeResource)
  const probe: Probe | undefined = asset?.latest
  if (!probe?.runtime || probe.runtime.profile !== bound.runtime?.profile)
    return { blocked: false, message: '目标一致，暂无可对照的运行版本。' }
  if (asset?.manual === 'stale' || manualState(probe, now) === 'stale')
    return { blocked: false, message: '目标一致，检查已超过十分钟或时间异常。发布前请重新核验。' }
  const version = probe.runtime.current
  const rows =
    version.routes ??
    (version.traffic
      ? [{ prefix: source.target.scope.split(' ')[1]!, traffic: version.traffic }]
      : [])
  if (JSON.stringify(version.stripPrefixes) !== JSON.stringify(selectedPrefixes(source.paths)))
    return { blocked: true, message: '转发方式与近期检查不符，请从当前版本重新导出模板。' }
  if (
    !source.digest ||
    source.digest !== version.digest ||
    rows.length !== source.paths.length ||
    comparison(rows, source.paths).some((r) => r.changed)
  )
    return { blocked: true, message: '参照版本与近期检查不符，请从当前版本重新导出模板。' }
  return { blocked: false, message: '目标和参照分流与近期检查一致。发布前仍需重新核验。' }
}
