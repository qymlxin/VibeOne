import { useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Database,
  Boxes,
  Activity,
  PanelTop,
  Network,
  HardDrive,
  Search,
} from 'lucide-react'
import { resourceKind } from './labels.ts'
import { engineLabels } from '../../../packages/contracts/resource-labels.ts'
import type { Environment } from '../../../packages/contracts/model.ts'
import { impact, type Asset } from '../../../packages/contracts/topology.ts'
import './topology.css'
type Visit = (
  where: 'topology' | 'resources' | 'work' | 'incidents' | 'connections',
  id?: string,
) => void
const states = {
  healthy: '健康',
  unhealthy: '异常',
  unknown: '未知',
  unchecked: '未检查',
  stale: '已过期',
  waiting: '等待采样',
  paused: '暂停',
  late: '延迟',
  off: '未启用',
}
function scheduled(r: Asset) {
  const m = r.monitor
  if (!m) return 'off'
  if (m.hold || m.until) return 'paused'
  if (m.late) return 'late'
  return m.streak ? (m.samples.at(-1)?.status ?? 'waiting') : 'waiting'
}
function Symbol({ r }: { r: Asset }) {
  const Icon =
    r.type === 'runtime' || r.type === 'kubernetes' || r.type === 'kubeobject'
      ? Boxes
      : r.type === 'postgres' || r.type === 'mysql' || r.type === 'redis'
        ? Database
        : r.type === 'node'
          ? HardDrive
          : r.type === 'http'
            ? PanelTop
            : r.type === 'search'
              ? Search
              : Activity
  return <Icon size={16} aria-hidden />
}
function Info({ r, kind }: { r: Asset; kind?: string }) {
  const manual = r.manual ?? 'unchecked'
  const auto = scheduled(r)
  return (
    <>
      <div className="map-name">
        <Symbol r={r} />
        <b>{r.name}</b>
      </div>
      <div>
        {kind ?? resourceKind(r)} · {r.environment}
      </div>
      <div>
        <code>{r.id}</code> · {r.owner}
      </div>
      <div className="map-signals">
        <span data-state={manual}>手动 {states[manual]}</span>
        <span data-state={auto}>巡检 {states[auto]}</span>
      </div>
    </>
  )
}
function Windowed<T>({
  items,
  show,
  name,
  size,
}: {
  items: T[]
  show: (row: T) => ReactNode
  name: string
  size: number
}) {
  const [cursor, go] = useState(0)
  const pages = Math.max(1, Math.ceil(items.length / size)),
    page = Math.min(pages - 1, cursor)
  return (
    <>
      {items.slice(page * size, (page + 1) * size).map(show)}
      {pages > 1 && (
        <div className="map-pager">
          <button
            className="icon"
            aria-label={name + '上一页'}
            disabled={!page}
            onClick={() => go(page - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span role="status">
            {page + 1} / {pages}
          </span>
          <button
            className="icon"
            aria-label={name + '下一页'}
            disabled={page + 1 >= pages}
            onClick={() => go(page + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </>
  )
}
export function TopologyView({
  resources,
  environments,
  id,
  configure,
  visit,
  stale = false,
}: {
  resources: Asset[]
  environments: Environment[]
  id?: string
  configure: boolean
  visit: Visit
  stale?: boolean
}) {
  const [list, change] = useState(false)
  const view = impact(resources, environments, id ?? resources[0]?.id ?? '')
  const configureButton = configure ? (
    <button className="outline small" onClick={() => visit('connections', 'dependency')}>
      <Network size={14} />
      配置资源依赖
    </button>
  ) : null
  if (!view)
    return (
      <div className="resource-map">
        <div className="map-note" role="status">
          {resources.length
            ? '该资源已移除或不属于当前项目。'
            : '资源目录还是空的。接入应用、基础设施或网关后即可查看关系。'}
        </div>
        {resources.length ? (
          <button className="outline" onClick={() => visit('topology')}>
            查看现有资源
          </button>
        ) : (
          configureButton
        )}
      </div>
    )
  const { selected, all, direct, inputs } = view
  const kinds = new Map(
    environments.flatMap((e) =>
      e.runtime && e.runtimeResource
        ? [[e.runtimeResource, engineLabels[e.runtime.kind]] as const]
        : [],
    ),
  )
  function neighbor(r: Asset) {
    return (
      <button className="map-node" key={r.id} onClick={() => visit('topology', r.id)}>
        <Info r={r} kind={kinds.get(r.id)} />
      </button>
    )
  }
  function route(first: string) {
    const parts = view!.path(first)
    const visible = parts.length > 5 ? [...parts.slice(0, 2), null, ...parts.slice(-2)] : parts
    return (
      <div className="map-path">
        {visible.map((r, i) => (
          <span key={r?.id ?? '…'}>
            {i > 0 && <ArrowRight aria-label="依赖" size={13} />}
            {r ? (
              r.id === selected.id ? (
                <b>{r.name}</b>
              ) : (
                <button
                  className="link"
                  aria-label={r.name + ' · 沿路径定位 ' + r.id}
                  onClick={() => visit('topology', r.id)}
                >
                  {r.name}
                </button>
              )
            ) : (
              <details>
                <summary>中间 {parts.length - 4} 项</summary>
                {parts.slice(2, -2).map((x) => (
                  <button key={x.id} className="link" onClick={() => visit('topology', x.id)}>
                    {x.name} · {x.id}
                  </button>
                ))}
              </details>
            )}
          </span>
        ))}
      </div>
    )
  }
  return (
    <section className="resource-map" aria-label="资源依赖视图">
      <div className="map-toolbar">
        <label>
          定位资源
          <select value={selected.id} onChange={(e) => visit('topology', e.target.value)}>
            {resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.id}
              </option>
            ))}
          </select>
        </label>
        {configureButton}
      </div>
      {stale && (
        <div className="map-note" role="alert">
          刷新失败，以下为上一次快照。请核对当前状态。
        </div>
      )}
      <p className="map-lead">
        箭头指向依赖项。选择相邻资源可继续查看，浏览器后退可返回上一个节点。
      </p>
      <div className="map-network">
        <section>
          <h2>
            直接依赖 <small>{inputs.length}</small>
          </h2>
          {inputs.length ? (
            <Windowed name="直接依赖" items={inputs} size={3} show={neighbor} />
          ) : (
            <p>尚未登记依赖</p>
          )}
        </section>
        <ArrowLeft className="map-edge" size={17} aria-hidden />
        <section className="map-center">
          <h2>当前资源</h2>
          <div className="map-node">
            <Info r={selected} kind={kinds.get(selected.id)} />
            <div className="map-actions">
              <button className="link" onClick={() => visit('resources', selected.id)}>
                资源检查 <ArrowUpRight size={13} />
              </button>
              {selected.monitor?.incident && (
                <button
                  className="link"
                  onClick={() => visit('incidents', selected.monitor?.incident)}
                >
                  巡检事件 <ArrowUpRight size={13} />
                </button>
              )}
            </div>
          </div>
        </section>
        <ArrowLeft className="map-edge" size={17} aria-hidden />
        <section>
          <h2>
            直接使用方 <small>{direct.length}</small>
          </h2>
          {direct.length ? (
            <Windowed name="直接使用方" items={direct} size={3} show={neighbor} />
          ) : (
            <p>尚未登记使用方</p>
          )}
        </section>
      </div>
      <div className="map-tabs">
        {[false, true].map((usage) => (
          <button aria-pressed={list === usage} key={String(usage)} onClick={() => change(usage)}>
            {usage ? '全部使用方' : '关联发布环境'}{' '}
            <b>{usage ? all.length : view.environments.length}</b>
          </button>
        ))}
      </div>
      <div className="map-note">
        只按已配置的依赖和必需检查展示可能影响，不代表故障或发布许可。每项展示一条最短路径。手动检查超过
        10 分钟即过期。
      </div>
      {list ? (
        all.length ? (
          <Windowed
            items={all}
            size={8}
            name="全部使用方"
            show={(r) => (
              <div className="map-row" key={r.id}>
                <div>
                  <strong>{r.name}</strong>
                  <small>
                    {r.owner} · {view.distance.get(r.id)} 层
                  </small>
                </div>
                {route(r.id)}
                <button
                  className="link"
                  onClick={() => visit('topology', r.id)}
                  aria-label={'查看依赖 ' + r.id}
                >
                  查看依赖 <ArrowUpRight size={13} />
                </button>
              </div>
            )}
          />
        ) : (
          <p>暂无已登记的使用方。</p>
        )
      ) : view.environments.length ? (
        <Windowed
          name="关联发布环境"
          items={view.environments}
          size={8}
          show={({ env, first }) => (
            <div className="map-row" key={env.id}>
              <div>
                <strong>{env.name}</strong>
                <small>
                  {env.production ? '生产' : '非生产'} ·{' '}
                  {first === selected.id ? '直接检查' : '间接依赖'}
                </small>
              </div>
              {route(first)}
              {env.occupiedBy ? (
                <button className="link" onClick={() => visit('work', env.occupiedBy)}>
                  {env.occupiedBy}
                  <ArrowUpRight size={13} />
                </button>
              ) : (
                <small>未被占用</small>
              )}
            </div>
          )}
        />
      ) : (
        <p>没有发布环境直接或间接依赖此资源。</p>
      )}
    </section>
  )
}
