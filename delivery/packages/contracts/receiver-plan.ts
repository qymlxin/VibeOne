import { z } from 'zod'
import { separateBusinessUrl } from './business.ts'
import { businessFields, engineLabels, templateFor, type Inputs } from './catalog.ts'
import { draft, type Draft } from './connections.ts'
import { hostConfig, hostIdentity, type HostConfig } from './host.ts'
import { packagePattern } from './images.ts'
import { origin, receiverConfig, type Destination } from './receiver.ts'
import { isGateway, type RouteFile } from './runtime.ts'
import {
  buildTemplate,
  collectPaths,
  scopeFor,
  toRouteFile,
  type RouteDraft,
  type TrafficTemplate,
} from './gateway-rules.ts'

export type Driver = keyof typeof engineLabels | 'kubernetes'
export type PoolInput = { pool: string; host: string; port: string; weight: string }
export type ReceiverInput = {
  driver: Driver
  project: string
  values: Inputs
  pools: PoolInput[]
  paths?: RouteDraft[]
}
export type Prepared = {
  config: HostConfig | Destination
  identity: string
  entries: Draft[]
  route?: RouteFile
  template?: TrafficTemplate
}

function add(kind: string, values: Inputs) {
  return draft(templateFor(kind)!, values)
}
const address = origin(true)
const labels: Record<string, string> = {
  project: '项目编号',
  environment: '环境编号',
  port: '接收器端口（1024 至 65535）',
  rolloutSeconds: '等待上限（5 至 1800 秒）',
  'profile.port': '服务端口（1024 至 65535）',
  'profile.name': '工作负载名称，请使用小写字母开头的标识',
  'profile.repository': '镜像仓库',
  'profile.user': '非特权 UID:GID',
  'profile.containerPort': '容器端口',
  'profile.cpus': 'CPU 上限（0.1 至 128）',
  'profile.memoryMB': '内存上限（32 至 262144 MiB）',
  'profile.serviceId': 'Swarm 服务 ID',
  'profile.probe': '本机健康路径',
  'profile.file': '文件绝对路径或后缀',
  'profile.home': '版本目录绝对路径',
  'profile.config': '主配置绝对路径',
  'profile.override': '覆盖文件绝对路径及 YAML 后缀',
  'profile.host': '完整路由域名',
  'profile.prefix': '带首尾斜线的路径前缀',
  'profile.entryPoint': '入口名称',
  'profile.checksum': '基准文件 sha256 摘要',
  'profile.project': 'Compose 项目名',
  'profile.paths': '路径授权，每个健康检查地址须由该路径独立响应',
  'profile.pools': '上游名称、地址和端口，各上游必须唯一',
  kubernetes: '集群 API 地址，请使用无路径的 HTTPS 地址',
  'image.uid': 'Deployment UID',
  'image.namespace': '命名空间',
  'image.deployment': 'Deployment 名称',
  'image.container': '容器名称',
  'image.repository': '镜像仓库',
}
function parse<T>(schema: z.ZodType<T>, raw: unknown) {
  const result = schema.safeParse(raw)
  if (result.success) return result.data
  const key = result.error.issues[0]?.path.slice(0, 2).join('.') ?? ''
  throw Error('请核对' + (labels[key] ?? '运行参数，基准文件与生成文件必须分开') + '。')
}
function number(s?: string) {
  return s && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(s) ? Number(s) : Number.NaN
}
export function checkReceiver({ values: v }: ReceiverInput, existingPackage?: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,55}$/.test(v.environment ?? ''))
    throw Error('环境编号最多 56 位，以字母或数字开头，仅含字母、数字、下划线和连字符。')
  if (!v.owner?.trim() || v.owner.length > 100 || !v.title?.trim() || v.title.length > 85)
    throw Error('请填写负责人（最多 100 字）和环境名称（最多 85 字）。')
  if (!packagePattern.test(v.package ?? '')) throw Error('请核对 CI 包名。')
  if (existingPackage && existingPackage !== v.package)
    throw Error('包名与已配置的持续集成不一致。')
  if (!address.safeParse(v.endpoint).success || !address.safeParse(v.workspace).success)
    throw Error('工作台与接收器地址必须为 HTTPS 源站或本机回环源站，不能带路径或末尾斜线。')
  const e = v.environment!,
    readId = e + '-deploy',
    httpId = e + '-ready'
  const endpoint = v.endpoint!
  const shared = { environment: e, owner: v.owner }
  const writes = add('webhook', {
    id: e,
    name: v.title,
    production: v.production ?? 'no',
    url: endpoint + '/deploy',
    checks: [readId, httpId].join(','),
  })
  const health = add('http', {
    ...shared,
    id: httpId,
    name: v.title + ' · 业务检查',
    url: v.health!,
    auth: v.auth ?? 'no',
    ...Object.fromEntries(
      businessFields.filter((f) => v[f.id] !== undefined).map((f) => [f.id, v[f.id]!]),
    ),
  })
  if (v.production === 'yes' && (!health.values.assertion || health.values.assertion === 'none'))
    throw Error('请选择 JSON 字段或纯文本匹配，完成生产业务验收配置。')
  if (!separateBusinessUrl(health.values.url!, [endpoint + '/deploy', endpoint + '/status']))
    throw Error('业务健康地址必须独立于接收器读写端点。')
  const ci =
    v.ci === 'yes'
      ? add('quality', {
          package: v.package!,
          source: v.source!,
          required: v.required!,
          requireRunnerTree: 'no',
        })
      : undefined
  return { writes, health, ci, resource: { ...shared, id: readId, name: v.title + ' · 发布目标' } }
}
function hostDetails({ driver: kind, values: v, pools }: ReceiverInput) {
  const base = { kind, name: v.name, port: number(v.port), probe: v.probe }
  const image = { ...base, repository: v.repository }
  switch (kind) {
    case 'supervisor':
      return { ...base, home: v.home, config: v.config, checksum: v.checksum }
    case 'pm2':
    case 'systemd':
      return { ...base, home: v.home }
    case 'docker':
    case 'podman':
      return {
        ...image,
        containerPort: number(v.containerPort),
        user: v.user,
        memoryMB: number(v.memoryMB),
        cpus: number(v.cpus),
      }
    case 'swarm':
      return { ...image, serviceId: v.serviceId }
    case 'compose':
      return {
        ...image,
        project: v.composeProject,
        file: v.file,
        override: v.override,
        checksum: v.checksum,
      }
    case 'caddy':
    case 'haproxy':
    case 'traefik':
    case 'nginx':
      return {
        ...base,
        home: v.home,
        file: v.file,
        host: v.host,
        prefix: v.prefix,
        pools: pools.map((p) => ({ pool: p.pool, host: p.host, port: number(p.port) })),
        ...(kind === 'nginx'
          ? { config: v.config, checksum: v.checksum }
          : kind === 'traefik'
            ? { entryPoint: v.entryPoint }
            : {}),
      }
    default:
      throw Error('请选择主机部署方式。')
  }
}
export async function prepareReceiver(
  request: ReceiverInput,
  existingPackage?: string,
): Promise<Prepared> {
  const { project, driver, values: v, pools } = request
  const { writes, health, ci, resource } = checkReceiver(request, existingPackage)
  const entries = ci ? [ci, writes, health] : [writes, health]
  const base = {
    project,
    environment: v.environment,
    workspace: v.workspace,
    port: number(v.receiverPort),
    rolloutSeconds: number(v.rollout),
  }
  if (request.paths && (!isGateway(driver) || request.paths.length < 2))
    throw Error('多路径网关至少需要两条路径。')
  if (v.stripPrefix !== undefined && v.stripPrefix !== 'yes' && v.stripPrefix !== 'no')
    throw Error('请核对转发方式。')
  if (v.stripPrefix === 'yes') {
    if (!isGateway(driver) || request.paths) throw Error('只有单路径网关可在顶层设置移除前缀。')
    if ((v.prefix ?? '/') === '/') throw Error('根路径不能移除前缀，请取消勾选或填写其他路径。')
  }
  if (driver === 'kubernetes') {
    const config = parse(receiverConfig, {
      ...base,
      kubernetes: v.kubernetes,
      image: {
        package: v.package,
        namespace: v.namespace,
        container: v.container,
        uid: v.uid,
        repository: v.repository,
        deployment: v.deployment,
      },
    })
    const { namespace, container, uid, repository, deployment } = config.image
    if (new URL(health.values.url!).origin === config.kubernetes)
      throw Error('请使用独立于集群 API 的业务健康地址。')
    entries.push(
      add('kubernetes', {
        ...resource,
        url: config.kubernetes,
        auth: 'yes',
        namespace,
        container,
        uid,
        repository,
        deployment,
        pinned: 'yes',
        package: config.image.package,
      }),
    )
    return { entries, config, identity: uid }
  }
  const paths =
    request.paths &&
    collectPaths(
      request.paths,
      pools.map((p) => p.pool),
    )
  const profile = {
    ...hostDetails(request),
    ...(v.stripPrefix === 'yes' ? { stripPrefix: true } : {}),
    ...(paths
      ? {
          prefix: scopeFor(paths),
          paths: paths.map(({ prefix, stripPrefix, pools }) => ({
            prefix,
            ...(stripPrefix ? { stripPrefix } : {}),
            pools,
          })),
        }
      : {}),
  }
  if (profile.port === base.port) throw Error('服务与接收器必须使用不同端口。')
  const config = parse(hostConfig, { ...base, package: v.package, profile })
  const contract = hostIdentity(config)
  if (!globalThis.crypto?.subtle)
    throw Error('请通过 HTTPS 或本机回环地址打开工作台，以便在本地计算策略指纹。')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(contract.source))
  const identity =
    'sha256:' + Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
  const { spec } = contract.bind(identity)
  const { runtime } = spec
  entries.push(
    add('runtime', {
      ...resource,
      profile: identity,
      url: v.endpoint + '/status',
      scope: runtime.scope,
      service: runtime.name,
      engine: runtime.kind,
      package: runtime.package,
    }),
  )
  if ('pools' in config.profile) {
    const rows =
      paths ??
      collectPaths(
        [{ prefix: config.profile.prefix, weights: pools.map((p) => p.weight) }],
        pools.map((p) => p.pool),
      )
    const route = toRouteFile(rows)
    const template = buildTemplate(spec, config.profile, route)
    return { entries, config, identity, route, template }
  }
  return { entries, config, identity }
}
