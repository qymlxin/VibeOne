import { gatewayKinds, processKinds, isGateway } from '../../../packages/plugin-sdk/src/runtime.ts'
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type FormEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  Container,
  Cpu,
  Download,
  FileCheck2,
  Network,
  Plus,
  Server,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import {
  businessFields,
  businessLabel,
  visibleField,
  engineLabels,
  type Inputs,
} from '../../../packages/contracts/catalog.ts'
import type { Draft } from '../../../packages/contracts/connections.ts'
import { downloadJson } from './download.ts'
import './receiver-view.css'
import { PrefixChoice } from './gateway-prefix.tsx'
import { PoolLabels, forwardingLabel } from './gateway-compare.tsx'
import { TrafficLauncher, PathMatrix, type AssessTraffic } from './gateway-view.tsx'
import type { RouteDraft } from '../../../packages/contracts/gateway-rules.ts'

import type {
  Driver,
  ReceiverInput,
  Prepared,
  PoolInput,
} from '../../../packages/contracts/receiver-plan.ts'
type Props = {
  project: string
  workspace: string
  quality?: string
  Modal: ComponentType<{ title: string; close: () => void; children: ReactNode; busy?: boolean }>
  inspect: (request: ReceiverInput) => void
  prepare: (request: ReceiverInput) => Promise<Prepared>
  insert: (entries: Draft[]) => void
  assess: AssessTraffic
}
const groups: { name: string; items: Driver[]; icon: LucideIcon }[] = [
  { name: '容器', items: ['docker', 'compose', 'podman', 'swarm'], icon: Container },
  { name: '进程', items: [...processKinds], icon: Cpu },
  { name: '网关', items: [...gatewayKinds], icon: Network },
  { name: '集群', items: ['kubernetes'], icon: Boxes },
]
const labels = { ...engineLabels, kubernetes: 'Kubernetes' }
const steps = ['选择部署方式', '设置环境', '运行策略', '核对与下载']
const defaults: Inputs = {
  receiverPort: '4320',
  rollout: '300',
  port: '8088',
  probe: '/healthz',
  containerPort: '8080',
  user: '65532:65532',
  memoryMB: '512',
  cpus: '1',
  prefix: '/',
  entryPoint: 'web',
  required: 'unit, integration',
  assertion: 'none',
  valueType: 'string',
}
const firstPools: PoolInput[] = [
  { pool: 'blue', host: '', port: '', weight: '100' },
  { pool: 'green', host: '', port: '', weight: '0' },
]
const saveJson = (value: unknown, name: string) =>
  downloadJson(new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n'), name)
const describe = (err: unknown) => (err instanceof Error ? err.message : '处理失败，请核对参数。')
export function ReceiverLauncher(props: Props) {
  const [open, set] = useState(false)
  return (
    <div className="receiver-launcher">
      <Server size={18} />
      <div>
        <strong>部署接收器</strong>
        <p>生成运行配置，关联发布环境和健康检查。</p>
      </div>
      <button className="outline" onClick={() => set(true)}>
        接入向导
        <ArrowRight size={14} />
      </button>
      <TrafficLauncher Modal={props.Modal} project={props.project} assess={props.assess} />
      {open && <ReceiverForm {...props} close={() => set(false)} />}
    </div>
  )
}
function ReceiverForm({
  Modal,
  project,
  workspace,
  quality,
  inspect,
  prepare,
  insert,
  close,
}: Props & { close: () => void }) {
  const [step, go] = useState(0)
  const [driver, choose] = useState<Driver>('docker')
  const [base, setBase] = useState<Inputs>({
    workspace,
    package: quality ?? '',
    ci: quality === undefined ? 'yes' : 'no',
  })
  const [details, setDetails] = useState<Partial<Record<Driver, Inputs>>>({})
  const [groupsByDriver, setPools] = useState<Partial<Record<Driver, PoolInput[]>>>({})
  const [pathsByDriver, savePaths] = useState<Partial<Record<Driver, RouteDraft[]>>>({})
  const [result, show] = useState<Prepared>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [notice, tell] = useState('')
  const fields = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const warning = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  useLayoutEffect(() => {
    if (error) warning.current?.focus()
  }, [error])
  useLayoutEffect(() => {
    if (!moved.current) return
    if (fields.current) fields.current.scrollTop = 0
    heading.current?.focus()
  }, [step])
  const values = { ...defaults, ...base, ...details[driver] }
  const pools = groupsByDriver[driver] ?? firstPools
  const paths = pathsByDriver[driver]
  const changeScope = useRef<'single' | 'multiple' | undefined>(undefined)
  useLayoutEffect(() => {
    if (!changeScope.current) return
    fields.current
      ?.querySelector<HTMLInputElement>(
        changeScope.current === 'single' ? '[name="prefix"]' : '.gt-matrix input',
      )
      ?.focus()
    changeScope.current = undefined
  }, [paths])
  function setPaths(next?: RouteDraft[]) {
    fail('')
    savePaths((old) => ({ ...old, [driver]: next }))
  }
  const request = { driver, project, values, pools, paths }
  const total = pools.reduce((a, v) => a + (Number(v.weight) || 0), 0)
  const gateway = isGateway(driver)
  const cluster = driver === 'kubernetes'
  const image = cluster || ['docker', 'podman', 'compose', 'swarm'].includes(driver)
  function move(i: number) {
    moved.current = true
    go(i)
    fail('')
    tell('')
  }
  function alert(message: string) {
    fail(message)
    tell('')
    if (message === error) warning.current?.focus()
  }
  function edit(key: string, value: string) {
    fail('')
    tell('')
    if (step === 1) setBase((old) => ({ ...old, [key]: value }))
    else setDetails((old) => ({ ...old, [driver]: { ...old[driver], [key]: value } }))
  }
  function update(rows: PoolInput[]) {
    fail('')
    setPools((old) => ({ ...old, [driver]: rows }))
  }
  async function digest(file: File) {
    wait(true)
    try {
      if (!file.size || file.size > 1048576) throw Error('请选择非空且不超过 1 MiB 的基准文件。')
      if (!globalThis.crypto?.subtle) throw Error('请通过 HTTPS 打开工作台，或手动填写文件摘要。')
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      edit(
        'checksum',
        'sha256:' +
          Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
      )
      tell('摘要已在本机计算，文件未上传。')
    } catch (err) {
      alert(describe(err))
    } finally {
      wait(false)
    }
  }
  async function advance(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    try {
      if (step === 1) inspect(request)
      if (step === 2) {
        if (gateway && !paths && total !== 100) throw Error('流量权重合计必须为 100%。')
        wait(true)
        const next = await prepare(request)
        show(next)
      }
      if (step === 3 && result) {
        insert(result.entries)
        close()
        return
      }
      move(step + 1)
    } catch (err) {
      alert(describe(err))
    } finally {
      wait(false)
    }
  }
  function field(id: string, title: string, placeholder?: string, hint?: string, numeric = false) {
    return (
      <label>
        {title}
        <input
          type="text"
          inputMode={numeric ? 'numeric' : undefined}
          value={values[id] ?? ''}
          placeholder={placeholder}
          name={id}
          aria-label={title}
          onChange={(e) => edit(id, e.target.value)}
          required
          autoComplete="off"
          maxLength={1000}
        />
        {hint && <small>{hint}</small>}
      </label>
    )
  }
  function flag(key: string, title: string) {
    return (
      <label className="connector-choice">
        <input
          type="checkbox"
          checked={values[key] === 'yes'}
          onChange={(e) => edit(key, e.target.checked ? 'yes' : 'no')}
        />
        {title}
      </label>
    )
  }
  function fraction(row: PoolInput, i: number) {
    const item = (key: keyof PoolInput, label: string, example: string) => (
      <label>
        {label}
        <input
          type="text"
          required
          aria-label={label + ' ' + (i + 1)}
          maxLength={255}
          autoComplete="off"
          placeholder={example}
          inputMode={key === 'port' || key === 'weight' ? 'numeric' : undefined}
          value={row[key]}
          onChange={(e) =>
            update(pools.map((p, n) => (n === i ? { ...p, [key]: e.target.value } : p)))
          }
        />
      </label>
    )
    return (
      <div key={i} className={'receiver-pool' + (paths ? ' gt-private' : '')}>
        {item('pool', '名称', 'blue')}
        {item('host', '主机', '127.0.0.1')}
        {item('port', '端口', '9101')}
        {!paths && item('weight', '权重 %', '100')}
        <button
          type="button"
          className="icon"
          disabled={pools.length === 1}
          aria-label={'移除上游 ' + (i + 1)}
          onClick={() => {
            update(pools.filter((_, n) => i !== n))
            if (paths)
              setPaths(paths.map((r) => ({ ...r, weights: r.weights.filter((_, n) => n !== i) })))
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
    )
  }
  return (
    <Modal title="部署接收器" busy={busy} close={close}>
      <form className="form-frame receiver-form" onSubmit={advance}>
        <div className="receiver-step">
          <span>{step + 1} / 4</span>
          <h3 ref={heading} tabIndex={-1}>
            {steps[step]}
          </h3>
          <small>{step ? labels[driver] : project}</small>
        </div>
        <div ref={fields} className="form-fields">
          <fieldset disabled={busy}>
            {error && (
              <div className="connection-warning" tabIndex={-1} role="alert" ref={warning}>
                {error}
              </div>
            )}
            {step === 0 && (
              <div className="receiver-kinds" role="radiogroup" aria-label="部署方式">
                {groups.map(({ name, items, icon: Icon }) => (
                  <div key={name}>
                    <div className="receiver-label">
                      <Icon size={15} />
                      {name}
                    </div>
                    <div className="receiver-select">
                      {items.map((kind) => (
                        <label key={kind} className={driver === kind ? 'chosen' : ''}>
                          <input
                            type="radio"
                            name="driver"
                            value={kind}
                            checked={driver === kind}
                            onChange={() => choose(kind)}
                          />
                          {labels[kind]}
                          {driver === kind && <Check size={15} />}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="muted">每个接收器管理一个目标。此处仅生成文件与接入草稿。</p>
              </div>
            )}
            {step === 1 && (
              <>
                <div className="receiver-pair">
                  {field('environment', '环境编号', 'canary')}
                  {field('title', '环境名称', '灰度环境')}
                </div>
                <div className="receiver-pair">
                  {field('owner', '负责人', '运维组')}
                  {field('package', 'CI 包名', 'orders')}
                </div>
                {field(
                  'workspace',
                  '工作台地址',
                  'https://delivery.example',
                  '填写接收器可达的源站，不带路径或末尾斜线。',
                )}
                {field(
                  'endpoint',
                  '接收器地址',
                  'https://ops.example',
                  '受信代理的源站地址，自动生成 /deploy' + (cluster ? '。' : ' 和 /status。'),
                )}
                {field(
                  'health',
                  '业务健康地址',
                  'https://shop.example/ready',
                  '由工作台独立探测。地址中不能包含访问凭据。',
                )}
                {flag('auth', '业务探针使用独立令牌')}
                {flag('production', '设为生产环境')}
                {businessFields
                  .filter((f) => visibleField(f, values))
                  .map(({ id, title, options, placeholder, limit, hint }) => {
                    const props = {
                      name: id,
                      'aria-label': title,
                      value: values[id] ?? '',
                      onChange: (e: { target: { value: string } }) => edit(id, e.target.value),
                      required: true,
                    }
                    return (
                      <label key={id}>
                        {title}
                        {options ? (
                          <select {...props}>
                            {options.map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            {...props}
                            autoComplete="off"
                            placeholder={placeholder}
                            maxLength={limit}
                          />
                        )}
                        {hint && <small>{hint}</small>}
                      </label>
                    )
                  })}
                {quality === undefined ? (
                  flag('ci', '同时接入持续集成')
                ) : (
                  <p className="muted">已有持续集成，请确保包名与 CI 一致。</p>
                )}
                {values.ci === 'yes' && (
                  <>
                    {field('source', '构建来源', 'https://ci.example/shop/orders')}
                    {field('required', '必需检查', 'unit, integration', '多个检查用逗号分隔。')}
                  </>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <div className="receiver-pair">
                  {field('receiverPort', '接收器端口', undefined, undefined, true)}
                  {field('rollout', '等待上限（秒）', undefined, undefined, true)}
                </div>
                {cluster ? (
                  <>
                    {field('kubernetes', '集群 API 地址', 'https://cluster.example:6443')}
                    <div className="receiver-pair">
                      {field('namespace', '命名空间', 'shop')}
                      {field('deployment', 'Deployment 名称', 'orders')}
                    </div>
                    {field('uid', 'Deployment UID', 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx')}
                    {field('container', '容器名称', 'api')}
                  </>
                ) : (
                  <>
                    <div className="receiver-pair">
                      {field('name', '工作负载名称', 'orders')}
                      {field('port', '服务端口', '8088', undefined, true)}
                    </div>
                    {field(
                      'probe',
                      '本机健康路径',
                      '/healthz',
                      gateway
                        ? '相对于路由前缀。接收器核对网关返回的版本标识和上游健康状态。'
                        : undefined,
                    )}
                  </>
                )}
                {image &&
                  field(
                    'repository',
                    '镜像仓库',
                    'registry.example/shop/orders',
                    '使用完整仓库地址，不含标签和摘要。',
                  )}
                {(driver === 'docker' || driver === 'podman') && (
                  <>
                    <div className="receiver-pair">
                      {field('containerPort', '容器端口', undefined, undefined, true)}
                      {field('user', '运行用户 UID:GID')}
                    </div>
                    <div className="receiver-pair">
                      {field('memoryMB', '内存上限（MiB）', undefined, undefined, true)}
                      {field('cpus', 'CPU 上限')}
                    </div>
                  </>
                )}
                {driver === 'swarm' && field('serviceId', 'Swarm 服务 ID', '25 位服务标识')}
                {driver === 'compose' && (
                  <>
                    {field('composeProject', 'Compose 项目名', 'shop')}
                    {field('file', '基础文件路径', '/srv/shop/compose.yaml')}
                    {field('override', '覆盖文件路径', '/srv/shop/orders.version.yaml')}
                  </>
                )}
                {!image && field('home', '版本目录', '/srv/shop', '使用接收器所在主机的绝对路径。')}
                {driver === 'supervisor' &&
                  field(
                    'config',
                    '控制端配置路径',
                    '/srv/shop/supervisorctl.conf',
                    '使用版本目录内的 supervisor.sock，仅重启指定程序。',
                  )}
                {gateway && (
                  <>
                    <div className={paths ? '' : 'receiver-pair'}>
                      {field('host', '路由域名', 'shop.example')}
                      {!paths &&
                        field(
                          'prefix',
                          '路径前缀',
                          '/orders/',
                          values.prefix === '/' ? '根路径会接收此域名的所有请求。' : undefined,
                        )}
                    </div>
                    {!paths && (
                      <PrefixChoice
                        prefix={values.prefix ?? '/'}
                        probe={values.probe}
                        enabled={values.stripPrefix === 'yes'}
                        onChange={(active) => edit('stripPrefix', active ? 'yes' : 'no')}
                      />
                    )}
                    {field(
                      'file',
                      '路由文件路径',
                      driver === 'nginx'
                        ? '/srv/edge/routes/orders.conf'
                        : driver === 'caddy'
                          ? '/srv/edge/orders.caddyfile'
                          : driver === 'haproxy'
                            ? '/srv/edge/orders.cfg'
                            : '/srv/edge/routes/orders.yaml',
                      driver === 'caddy'
                        ? '独立 Caddyfile，使用版本目录中的 caddy-admin.sock。需要加权轮询模块。'
                        : driver === 'haproxy'
                          ? '独立 .cfg 文件，使用同名的 systemd 用户服务重载。'
                          : undefined,
                    )}
                    {driver === 'nginx'
                      ? field('config', '主配置路径', '/srv/edge/nginx.conf')
                      : driver === 'traefik'
                        ? field('entryPoint', '入口名称', 'web')
                        : null}
                  </>
                )}
                {(driver === 'nginx' || driver === 'compose' || driver === 'supervisor') && (
                  <>
                    {field(
                      'checksum',
                      '基准文件摘要',
                      'sha256:…',
                      driver === 'nginx'
                        ? '校验 NGINX 主配置。'
                        : driver === 'supervisor'
                          ? '校验 Supervisor 控制端配置。'
                          : '校验 Compose 基础文件。',
                    )}
                    <label className="receiver-file">
                      <FileCheck2 size={15} />
                      选择本地文件计算摘要
                      <input
                        type="file"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) void digest(file)
                          e.currentTarget.value = ''
                        }}
                      />
                    </label>
                  </>
                )}
                {notice && (
                  <p role="status" className="muted">
                    {notice}
                  </p>
                )}
                {gateway && (
                  <div className="receiver-traffic">
                    {paths ? (
                      <div className="receiver-label">私有上游地址</div>
                    ) : (
                      <>
                        <div className="receiver-label">
                          <strong>上游分流</strong>
                          <span className="grow" />
                          <strong role="status" className={total === 100 ? '' : 'bad'}>
                            合计 {total}%
                          </strong>
                        </div>
                        <div className="receiver-meter">
                          {pools.map((p, i) => (
                            <span
                              key={i}
                              style={{
                                width: Math.max(0, Math.min(100, Number(p.weight) || 0)) + '%',
                              }}
                            />
                          ))}
                        </div>
                        <small>权重合计为 100%，0 表示备用。最多同时启用 8 个上游。</small>
                      </>
                    )}
                    {pools.map(fraction)}
                    <button
                      type="button"
                      className="link"
                      disabled={pools.length >= 32}
                      onClick={() => {
                        update([...pools, { pool: '', host: '', port: '', weight: '0' }])
                        if (paths)
                          setPaths(paths.map((r) => ({ ...r, weights: [...r.weights, null] })))
                        requestAnimationFrame(() =>
                          fields.current
                            ?.querySelector<HTMLInputElement>(
                              '[aria-label="名称 ' + (pools.length + 1) + '"]',
                            )
                            ?.focus(),
                        )
                      }}
                    >
                      <Plus size={14} />
                      添加上游
                    </button>
                    {paths ? (
                      <PathMatrix
                        aliases={pools.map((p) => p.pool)}
                        initial={1}
                        paths={paths}
                        probe={values.probe}
                        adjust={setPaths}
                        collapse={(r) => {
                          changeScope.current = 'single'
                          setPaths()
                          edit('prefix', r.prefix)
                          edit('stripPrefix', r.stripPrefix ? 'yes' : 'no')
                          update(pools.map((p, i) => ({ ...p, weight: r.weights[i] ?? '0' })))
                        }}
                      />
                    ) : (
                      <div className="gt-count gt-more">
                        <small>同一域名下可按路径独立授权和分流。</small>
                        <button
                          type="button"
                          className="link"
                          onClick={() => {
                            changeScope.current = 'multiple'
                            setPaths([
                              {
                                prefix: values.prefix ?? '/',
                                stripPrefix: values.stripPrefix === 'yes',
                                weights: pools.map((p) => p.weight),
                              },
                              { prefix: '', weights: pools.map(() => null) },
                            ])
                            edit('stripPrefix', 'no')
                          }}
                        >
                          <Plus size={14} />
                          添加路径
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {step === 3 && result && (
              <>
                <dl className="receiver-summary">
                  <div>
                    <dt>环境</dt>
                    <dd>
                      {project} / {values.environment} ·{' '}
                      {values.production === 'yes' ? '生产' : '非生产'}
                    </dd>
                  </div>
                  <div>
                    <dt>发布地址</dt>
                    <dd>{values.endpoint}/deploy</dd>
                  </div>
                  <div>
                    <dt>健康检查</dt>
                    <dd>{values.health}</dd>
                  </div>
                  <div>
                    <dt>响应验证</dt>
                    <dd>{businessLabel(values.assertion)}</dd>
                  </div>
                  <div>
                    <dt>{cluster ? '部署 UID' : '策略指纹'}</dt>
                    <dd>
                      <code>{result.identity}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>将新增</dt>
                    <dd>
                      {result.entries.map((r) => (
                        <div key={r.key}>{r.key}</div>
                      ))}
                    </dd>
                  </div>
                  {gateway && (
                    <div>
                      <dt>分流</dt>
                      <dd>
                        {result.template
                          ? result.template.paths.map((r) => {
                              const standby = r.pools.filter(
                                (p) => !r.traffic.some((t) => t.pool === p),
                              )
                              return (
                                <div key={r.prefix} className="gt-path-line">
                                  <code>{r.prefix}</code> · {forwardingLabel(r.stripPrefix)}
                                  {r.prefix === '/' && (
                                    <div className="bad">根路径接收此域名下的其他请求。</div>
                                  )}
                                  <PoolLabels route={r} />
                                  {standby.length > 0 && (
                                    <small>已授权备用 · {standby.join('、')}</small>
                                  )}
                                </div>
                              )
                            })
                          : pools
                              .filter((p) => +p.weight > 0)
                              .map((p) => p.pool + ' ' + p.weight + '%')
                              .join(' · ')}
                        {result.template && (
                          <small className="gt-rebind">修改转发方式需要重新绑定接收器策略。</small>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="receiver-download">
                  <button
                    type="button"
                    className="outline"
                    onClick={() => saveJson(result.config, 'config.json')}
                  >
                    <Download size={15} />
                    下载 config.json
                  </button>
                  {result.route !== undefined && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => saveJson(result.route, values.name + '.json')}
                    >
                      <Download size={15} />
                      下载分流文件
                    </button>
                  )}
                  {result.template && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => saveJson(result.template, values.name + '.traffic.json')}
                    >
                      <Download size={15} />
                      下载分流模板
                    </button>
                  )}
                </div>
                {result.template && (
                  <p className="muted">
                    模板用于下次调整权重，仅包含公开目标、路径与上游别名。变更授权范围需重新登记策略。
                  </p>
                )}
                <p className="muted">
                  请将 config.json 保存在接收器私有目录。独立挂载 DEPLOY_SIGN、DEPLOY_RECEIPT 和{' '}
                  {cluster ? 'KUBE_TOKEN。集群写令牌与工作台只读令牌分开。' : 'RUNTIME_READ。'}
                </p>
                {gateway && (
                  <p className="muted">分流文件随制品存放在 routes/{values.name}.json。</p>
                )}
                <details>
                  <summary>查看本地配置</summary>
                  <pre>{JSON.stringify(result.config, null, 2)}</pre>
                </details>
              </>
            )}
          </fieldset>
        </div>
        <footer className="actions">
          {step ? (
            <button
              type="button"
              disabled={busy}
              className="outline"
              onClick={() => move(step - 1)}
            >
              <ArrowLeft size={15} />
              上一步
            </button>
          ) : (
            <button type="button" className="outline" onClick={close}>
              取消
            </button>
          )}
          <span className="grow" />
          <button className="primary" type="submit" disabled={busy}>
            {busy ? '正在核对…' : step === 3 ? '加入接入方案' : step === 2 ? '核对配置' : '下一步'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
