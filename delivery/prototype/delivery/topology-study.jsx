import { useState } from 'react'
import { TopologyView } from '../../apps/web/src/topology-view.tsx'
const sample = [
  ['api', '订单 API', 'runtime', '开发组', ['db', 'redis']],
  ['db', '订单主库', 'postgres', '数据组', []],
  ['redis', '订单缓存', 'redis', '数据组', []],
  ['edge', 'NGINX 网关', 'runtime', '平台组', ['api']],
  ['reports', '财务报表', 'kubernetes', '对账组', ['api']],
  ['mobile', '移动端入口', 'http', '移动组', ['edge']],
  ['work', '归档任务', 'node', '运维组', ['reports']],
  ['trace', '链路核对', 'tempo', '运维组', ['work']],
  ['q', '归档写入', 'search', '搜索组', ['trace']],
  ['q2', '归档网关', 'runtime', '运维组', ['q']],
].map(([id, name, type, owner, dependsOn], i) => ({
  id,
  name,
  type,
  owner,
  dependsOn,
  environment: i < 3 ? 'online' : 'main',
  manual: i === 1 ? 'stale' : i === 2 ? 'unchecked' : 'healthy',
  monitor:
    i < 2
      ? {
          streak: 1,
          samples: [{ status: i === 1 ? 'unhealthy' : 'healthy' }],
          incident: i === 1 ? 'I-26' : undefined,
        }
      : undefined,
}))
const env = [
  {
    id: 'prod',
    name: '生产集群',
    production: true,
    checks: ['edge', 'mobile'],
    occupiedBy: 'SHOP-128',
  },
  { id: 'archive', name: '归档', production: false, checks: ['q2'] },
  { id: 'online', name: '在线服务', checks: ['api'] },
]
export function TopologyStudy() {
  const [id, pick] = useState('api'),
    [mode, switchTo] = useState('graph'),
    [out, show] = useState('')
  const resources =
    mode === 'empty'
      ? []
      : mode === 'single'
        ? [{ ...sample[1], dependsOn: [] }]
        : mode === 'cycle'
          ? sample.map((r, i) => ({ ...r, dependsOn: i === 1 ? ['api'] : r.dependsOn }))
          : mode === 'long'
            ? Array.from({ length: 20 }, (_, i) => ({
                ...sample[0],
                id: 'id' + i,
                name: '订单出口' + 'e'.repeat(64) + i,
                owner: '负责人'.repeat(8),
                dependsOn: i ? ['id0'] : [],
              }))
            : sample
  return (
    <main style={{ maxWidth: 1060, padding: '18px 18px 30px', margin: 'auto' }}>
      <h1>资源依赖</h1>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0 20px' }}>
        <select
          className="source-select"
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => {
            switchTo(e.target.value)
            pick(e.target.value === 'missing' ? 'missing' : undefined)
          }}
        >
          {Object.entries({
            graph: '有依赖',
            empty: '无资源',
            single: '无依赖',
            missing: '已移除',
            long: '长内容',
            cycle: '循环依赖',
            stale: '过期',
            viewer: '观察员',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="link" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
          切换主题
        </button>
        <output>{out}</output>
      </div>
      <TopologyView
        key={mode + id}
        id={id}
        configure={mode !== 'viewer'}
        resources={resources}
        environments={env}
        stale={mode === 'stale'}
        visit={(page, key) => (page === 'topology' ? pick(key) : show(page + '/' + key))}
      />
    </main>
  )
}
