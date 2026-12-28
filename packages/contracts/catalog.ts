import { businessLabel, engineLabels } from './resource-labels.ts'
export { businessLabel, engineLabels } from './resource-labels.ts'
import { gitlabReplyFields } from './gitlab-reply-fields.ts'
import { wecomTemplate } from './wecom-template.ts'
import { runtimeKinds } from '../plugin-sdk/src/runtime.ts'
export const pluginGroups = [
  'requirement',
  'proposal',
  'build',
  'design',
  'review',
  'task',
  'intake',
  'run',
  'release',
  'incident',
  'probe',
  'comment',
  'iteration',
] as const
const pluginLabels: Record<(typeof pluginGroups)[number], string> = {
  requirement: '需求',
  proposal: '提案',
  build: '构建',
  design: '设计',
  review: '评审',
  task: '任务',
  intake: '收件',
  run: 'AI 执行',
  release: '发布',
  incident: '事件',
  probe: '检查',
  comment: '评论',
  iteration: '迭代计划',
}
export type Inputs = Record<string, string>
export type Field = {
  id: string
  title: string
  hint?: string
  placeholder?: string
  optional?: boolean
  type?: 'check' | 'select' | 'memo' | 'multi' | 'number'
  options?: [string, string][]
  initial?: string
  when?: [string, string, ...string[]]
  alsoWhen?: [string, string]
  confirmation?: boolean
  limit?: number
  itemLimit?: number
  format?:
    | 'url'
    | 'draftUrl'
    | 'slug'
    | 'integer'
    | 'metric'
    | 'percent'
    | 'mountpoint'
    | 'host'
    | 'domain'
    | 'digest'
    | 'package'
    | 'decimal'
    | 'labels'
    | 'repository'
    | 'uuid'
    | 'source'
    | 'ids'
    | 'repo'
    | 'scope'
}
export function visibleField(field: Field, values: Inputs) {
  return (
    (!field.when || field.when.slice(1).includes(values[field.when[0]] ?? '')) &&
    (!field.alsoWhen || values[field.alsoWhen[0]] === field.alsoWhen[1])
  )
}
export type Template = {
  kind: string
  title: string
  about: string
  section: string
  fields: Field[]
  repeat?: boolean
  credential?: string
}
const generated = '启用时由部署主机生成独立凭据，方案内只保留用途。'
const offline = '外部服务密钥在部署主机上单独提供，请勿粘贴到方案。'
const intake = '业务收集',
  development = '开发与评审',
  deploy = '发布与网关',
  ops = '基础设施',
  hooks = '通知与插件'
const text = (
  id: string,
  title: string,
  placeholder?: string,
  extra: Partial<Field> = {},
): Field => ({ id, title, placeholder, ...extra })
const slug = (id: string, title: string, placeholder?: string): Field =>
  text(id, title, placeholder, { format: 'slug', limit: 64 })
const url = (title: string, placeholder?: string, id = 'url'): Field =>
  text(id, title, placeholder ?? 'https://…', {
    format: 'url',
    limit: 1000,
    hint: '使用 HTTPS 或本机回环地址，不含凭据、查询参数和片段。',
  })
const flag = (id: string, title: string, initial = false, hint?: string): Field => ({
  id,
  title,
  initial: initial ? 'yes' : 'no',
  type: 'check',
  hint,
})
const list = (
  id: string,
  title: string,
  placeholder: string,
  format: 'labels' | 'ids' = 'ids',
): Field =>
  text(id, title, placeholder, {
    type: 'memo',
    format,
    limit: 4400,
    hint: '每行填写一项，也可用英文逗号分隔。',
  })
const select = (
  id: string,
  title: string,
  options: [string, string][],
  initial?: string,
): Field => ({ id, title, type: 'select', initial: initial ?? options[0]![0], options })
const number = (id: string, title: string, initial?: string): Field => ({
  id,
  title,
  type: 'number',
  format: 'integer',
  initial,
})
const windowField = (id: string, title: string, initial: string, hint: string): Field => ({
  ...number(id, title, initial),
  when: ['checkWindow', 'yes'],
  hint,
})
const capacityLimit = (id: string, title: string, initial: string, hint?: string): Field => ({
  ...number(id, title, initial),
  format: 'percent',
  limit: 3,
  when: ['checkMount', 'yes'],
  hint,
})
const mergeFields: Field[] = [
  select('forge', '代码平台', [
    ['github', 'GitHub'],
    ['gitlab', 'GitLab'],
  ]),
  text('repositoryUrl', '代码仓库地址', 'https://github.com/org/orders', {
    format: 'url',
    limit: 1000,
    hint: '填写 HTTPS 项目主页地址，省略末尾的 / 或 .git。',
  }),
  number('repositoryId', '仓库数字编号'),
  text('branch', '目标分支', 'main', { limit: 180 }),
]
const feedback = flag('feedback', '允许人工回告业务方', false, '仅新收件生效，发送前需要逐次确认。')
const reply: Field = {
  ...list('replyTo', '回告会话白名单', '仅允许已启用的接收会话', 'labels'),
  when: ['feedback', 'yes'],
  hint: '只允许收件白名单中的会话，每行一个编号。',
}
const comments = { ...feedback, hint: '仅新收件生效。请在主机另配独立的工单评论令牌。' }
const receiveReplies: Field = {
  id: 'receiveReplies',
  title: '接收业务回复',
  type: 'check',
  initial: 'no',
  hint: '仅限启用后新收的原消息。回复由产品人员核对，不会自动回告。',
}
const when: NonNullable<Field['when']> = ['receiveReplies', 'yes']
const githubReplies: Field[] = [
  receiveReplies,
  {
    id: 'repositoryId',
    title: '仓库数字 ID',
    type: 'number',
    format: 'integer',
    when,
    hint: '必须与签名事件中的仓库编号一致。',
  },
  {
    id: 'replyAuthors',
    title: '允许回复的用户 ID',
    type: 'memo',
    format: 'ids',
    limit: 2000,
    when,
    hint: '仅限人工账号，填写 GitHub 数字 ID，每行一个，最多 100 人。',
  },
  {
    id: 'replyService',
    title: '回告服务账号 ID',
    type: 'number',
    format: 'integer',
    optional: true,
    when,
    hint: '同时启用回告时必填。该账号不得加入允许回复的用户。',
  },
]
const feishuReplies: Field[] = [
  receiveReplies,
  {
    id: 'replyConversations',
    title: '接收回复的会话',
    type: 'memo',
    format: 'labels',
    when,
    hint: '仅填收件白名单中的会话，每行一个。只接收原发送人的文本回复。',
  },
]
const chat = [
  text('appId', '应用 ID', '企业应用的 App ID'),
  list('conversations', '会话白名单', '仅接收这些群聊或会话', 'labels'),
  feedback,
  reply,
]
const base = [
  slug('id', '资源编号', 'orders-api'),
  text('name', '资源名称', '订单服务'),
  slug('environment', '所属环境编号', 'canary'),
  text('owner', '负责人', '运维组'),
]
const env = [slug('id', '环境编号', 'canary'), text('name', '环境名称', '灰度环境')]
const auth = flag('auth', '使用独立的 Bearer 令牌', true)
const pkg = text('package', 'CI 包名', 'orders', { format: 'package' })
const checks = list('checks', '检查项编号', 'orders-api, orders-ready')
const query = text('query', '查询表达式', undefined, { type: 'memo', limit: 1200 })
const box = [
  flag('pinned', '发布时绑定镜像', false, '绑定后还需 CI、签名发布环境及读权限。'),
  ...[
    { ...pkg, optional: true, hint: '填写后核对受管接收器与持续集成的包名。' },
    text('uid', 'Deployment UID', 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', { format: 'uuid' }),
    slug('container', '容器名称', 'api'),
    text('repository', '镜像仓库', 'registry.example/shop/orders', { format: 'repository' }),
  ].map((field) => ({ ...field, when: ['pinned', 'yes'] as [string, string] })),
]
const entry = (
  section: string,
  kind: string,
  title: string,
  about: string,
  fields: Field[],
  credential?: string,
  repeat = false,
): Template => ({ section, kind, title, about, fields, credential, repeat })
const resource = (
  kind: string,
  title: string,
  about: string,
  fields: Field[],
  credential = offline,
) => entry(ops, kind, title, about, [...base, ...fields], credential, true)
const domain = text('host', '已授权域名', 'orders.example', {
  format: 'domain',
  limit: 254,
  hint: '仅填一个完整域名，不含协议、端口、路径或通配符。',
})
const databaseFields = (port: string, hint: string) => [
  text('host', '主机域名', 'db.example', {
    format: 'host',
    hint: '仅通过 TLS 连接，证书必须与域名匹配。',
  }),
  number('port', '端口', port),
  text('user', '巡检账户', 'monitor', { hint }),
]
export const businessFields: Field[] = [
  {
    ...select('assertion', '响应验证', [
      ['none', businessLabel()],
      ['json', businessLabel('json')],
      ['text', businessLabel('text')],
    ]),
    hint: '生产环境须匹配业务响应。仅填写公开的状态值。',
  },
  text('pointer', 'JSON 字段路径', '/status', {
    limit: 200,
    when: ['assertion', 'json'],
    hint: '用 / 分隔，最多 8 层，如 /data/0/ready。',
  }),
  {
    ...select('valueType', '预期类型', [
      ['string', '字符串'],
      ['boolean', '布尔值'],
      ['integer', '整数'],
    ]),
    when: ['assertion', 'json'],
  },
  text('jsonValue', '预期字段值', 'UP', {
    limit: 64,
    when: ['assertion', 'json'],
    hint: '区分大小写。布尔值填 true 或 false。',
  }),
  text('textValue', '预期纯文本', 'ok', {
    limit: 64,
    when: ['assertion', 'text'],
    hint: '完整匹配，允许末尾一次换行。',
  }),
]
export const catalog: Template[] = [
  entry(
    intake,
    'feishu',
    '飞书',
    '通过长连接接收会话白名单内的消息。',
    [...chat, ...feishuReplies],
    offline,
  ),
  entry(
    intake,
    'dingtalk',
    '钉钉',
    '通过 Stream 接收企业应用的业务消息。',
    [
      ...chat,
      {
        ...text('robot', '机器人编码'),
        when: ['feedback', 'yes'],
        hint: '只支持企业应用的群消息。',
      },
    ],
    offline,
  ),
  wecomTemplate,
  entry(
    intake,
    'github',
    'GitHub Issues',
    '将指定仓库的问题整理为需求来源。',
    [text('repository', '代码仓库', 'org/repo', { format: 'repo' }), comments, ...githubReplies],
    generated,
  ),
  entry(
    intake,
    'gitlab',
    'GitLab Issues',
    '通过签名 Webhook 接收非保密工单。',
    [
      number('projectId', '项目数字 ID'),
      {
        ...url('项目地址', 'https://gitlab.example/org/orders', 'projectUrl'),
        hint: '填写 HTTPS 项目主页地址，省略末尾的 / 或 .git。',
      },
      comments,
      ...gitlabReplyFields,
    ],
    '签名密钥由主机生成。启用回复或回告时，请在主机另配各自的令牌。',
  ),
  entry(
    intake,
    'jira',
    'Jira Cloud',
    '仅接收带指定标签、明确无安全级别的新工单。',
    [
      {
        ...url('站点地址', 'https://company.atlassian.net', 'site'),
        hint: '仅填写 https://站点名.atlassian.net，不含路径和结尾斜杠。',
      },
      number('projectId', '项目数字 ID'),
      text('projectKey', '项目键', 'SHOP'),
      text('label', '入站标签', 'vibeone'),
      comments,
      {
        ...text('cloudId', '云端站点编号', undefined, { format: 'uuid' }),
        when: ['feedback', 'yes'],
        hint: '填写 Jira Cloud 站点的 Cloud ID，使用服务账号的限定范围令牌。',
      },
    ],
    generated +
      '创建事件必须含 issue.fields.security 且值为 null。缺失时拒收。启用前在源码目录运行 npm run jira:check 核对样本。',
  ),
  entry(intake, 'intake', 'CloudEvents', '从自有工单系统接收标准事件。', [], generated),
  entry(
    intake,
    'bot',
    '需求整理机器人',
    '用企业自有接口、火山方舟或阿里云百炼起草需求。',
    [
      select('provider', '服务商', [
        ['ark', '火山方舟'],
        ['bailian', '阿里云百炼'],
        ['enterprise', '企业自有接口'],
      ]),
      text('model', '模型或推理接入点', '服务商提供的模型标识', {
        when: ['provider', 'ark', 'bailian'],
      }),
      text('url', '企业整理服务地址', 'https://intake.example/v1/draft', {
        format: 'draftUrl',
        limit: 1000,
        when: ['provider', 'enterprise'],
        hint: '固定 HTTPS 地址，包含路径，不含令牌、查询参数或片段。仅支持需求草稿协议 v1。',
      }),
      { ...slug('workspace', '百炼工作空间 ID'), when: ['provider', 'bailian'] },
      {
        ...select('region', '服务区域', [
          ['cn-beijing', '北京'],
          ['us-east-1', '弗吉尼亚'],
          ['ap-southeast-1', '新加坡'],
          ['ap-northeast-1', '东京'],
        ]),
        when: ['provider', 'bailian'],
      },
    ],
    offline,
  ),
  entry(
    development,
    'runner',
    '编码执行器',
    '仅允许 Codex 和 Claude Code 官方 SDK。',
    [
      {
        id: 'engines',
        title: '允许的引擎',
        type: 'multi',
        initial: 'codex',
        options: [
          ['codex', 'Codex'],
          ['claude', 'Claude Code'],
        ],
      },
      flag('readOnly', '只读运行', true, '启用后只能进行设计、评审和分析。'),
      {
        ...number('dailyStarts', '每日启动上限'),
        optional: true,
        hint: '按 UTC 自然日计数，最多 100000。',
      },
      {
        ...number('monthlyStarts', '每月启动上限'),
        optional: true,
        hint: '按 UTC 自然月计数，最多 3100000。日、月限额同时生效。',
      },
    ],
    generated,
  ),
  entry(development, 'security', '评审规则', '约束申请人与评审人，要求方案提供原型验证记录。', [
    flag('separateReviews', '独立评审', true),
    flag('requirePrototype', '强制原型验证', true),
  ]),
  entry(
    development,
    'quality',
    '持续集成',
    '用构建证据核对提交、制品和必需的 CI 检查。',
    [
      text('source', '构建来源', 'https://ci.example/shop/orders', {
        format: 'source',
        limit: 168,
      }),
      pkg,
      list('required', '必需检查', 'unit, integration'),
      flag(
        'requireRunnerTree',
        '核对执行器提交的源码树',
        false,
        '要求项目启用允许写入的编码执行器。',
      ),
      flag('requireMerge', '核对仓库合并记录', false, '需要独立的只读令牌，CI 需上报合并编号。'),
      ...mergeFields.map((field): Field => ({ ...field, when: ['requireMerge', 'yes'] })),
    ],
    generated,
  ),
  entry(
    deploy,
    'webhook',
    '签名发布环境',
    '按环境审批、签名下发、核对回执与健康结果。',
    [...env, url('下发地址', 'https://ops.example/deploy'), flag('production', '生产环境'), checks],
    generated,
    true,
  ),
  entry(
    deploy,
    'manual',
    '手动演练环境',
    '仅限非生产环境，由运维人员登记发布结果。',
    [...env, checks],
    undefined,
    true,
  ),
  entry(
    deploy,
    'runtime',
    '主机与网关',
    'Docker、Compose、Podman、Swarm、PM2、systemd、Supervisor、NGINX、Traefik、Caddy 和 HAProxy。',
    [
      ...base,
      url('只读状态地址', 'https://ops.example/status'),
      select(
        'engine',
        '部署方式',
        runtimeKinds.map((k) => [k, engineLabels[k]]),
      ),
      slug('service', '工作负载名称', 'orders'),
      text('scope', '作用范围', 'shop.example /orders/', { format: 'scope', limit: 350 }),
      pkg,
      text('profile', '策略指纹', 'sha256:…', {
        format: 'digest',
        hint: '填写 runtime target 导出的绑定，或使用接收器向导。',
      }),
    ],
    generated,
    true,
  ),
  entry(
    deploy,
    'kubernetes',
    'Kubernetes',
    '核对副本和镜像摘要，可绑定受管 Deployment。',
    [
      ...base,
      url('集群 API 地址', 'https://cluster.example:6443'),
      slug('namespace', '命名空间', 'shop'),
      text('deployment', 'Deployment 名称', 'orders'),
      auth,
      ...box,
    ],
    offline,
    true,
  ),
  entry(deploy, 'promotion', '环境晋级', '让同一制品逐环境通过验证，生产环境排在最后。', [
    list('path', '按顺序填写环境编号', 'preview, canary, live'),
  ]),
  entry(
    ops,
    'monitor',
    '定时巡检',
    '连续未通过时创建事件，健康后自动恢复。',
    [
      slug('id', '资源编号', 'orders-api'),
      select(
        'interval',
        '检查间隔',
        [
          ['30', '30 秒'],
          ['60', '1 分钟'],
          ['300', '5 分钟'],
          ['900', '15 分钟'],
          ['3600', '1 小时'],
        ],
        '60',
      ),
      { ...number('failures', '触发次数', '3'), hint: '连续未通过次数，含未知，1 至 10 次。' },
      { ...number('recoveries', '恢复次数', '2'), hint: '连续健康次数，1 至 10 次。' },
      select('severity', '事件级别', [
        ['warning', '警告'],
        ['critical', '严重'],
      ]),
    ],
    undefined,
    true,
  ),
  entry(
    ops,
    'dependency',
    '资源依赖',
    '登记使用方与直接依赖，辅助判断发布影响。',
    [
      slug('id', '使用方资源编号', 'gateway'),
      {
        ...list('dependsOn', '直接依赖的资源编号', 'orders-api, inventory'),
        hint: '每行一项或用英文逗号分隔，最多 50 项。',
      },
    ],
    undefined,
    true,
  ),
  resource('http', 'HTTP', '检查服务连通性，或验证业务响应。', [
    url('检查地址', 'https://shop.example/ready'),
    flag('auth', '使用独立的 Bearer 令牌'),
    ...businessFields,
  ]),
  resource(
    'tls',
    'TLS 证书',
    '验证网关身份，提前发现证书续期风险。',
    [
      domain,
      { ...number('minDays', '最低剩余天数', '30'), hint: '1 至 365 天。按完整的 24 小时计算。' },
    ],
    '仅在 443 端口验证域名及证书链，不发送业务请求。',
  ),
  resource(
    'dns',
    'DNS 记录',
    '核对域名解析结果，识别新增或缺失的记录。',
    [
      domain,
      select('record', '记录类型', [
        ['A', 'A · IPv4'],
        ['AAAA', 'AAAA · IPv6'],
        ['CNAME', 'CNAME · 别名'],
      ]),
      text('expected', '预期记录值', '每行一个值，也可用英文逗号分隔', {
        type: 'memo',
        hint: 'A 或 AAAA 填 1 至 16 个地址，CNAME 只填一个目标域名。',
      }),
    ],
    '使用主机配置的 DNS 服务器，解析结果须与预期完全一致。',
  ),
  resource(
    'kubeobject',
    'Kubernetes 对象',
    '只读检查 StatefulSet、DaemonSet、Job 和持久卷声明（PVC）。',
    [
      select('objectKind', '对象类型', [
        ['StatefulSet', 'StatefulSet · 有状态服务'],
        ['DaemonSet', 'DaemonSet · 节点守护'],
        ['Job', 'Job · 批处理任务'],
        ['PersistentVolumeClaim', 'PVC · 持久卷声明'],
      ]),
      text('url', '集群 API 源站', 'https://cluster.example:6443', {
        format: 'url',
        limit: 512,
        hint: '仅填 HTTPS 源站，可含端口，不带路径或查询参数。',
      }),
      slug('namespace', '命名空间', 'shop'),
      text('objectName', '对象名称', 'orders', { format: 'host', limit: 253 }),
      text('uid', '对象 UID', 'cf379db1-f332-4ba8-b3f6-ad581a25630f', {
        format: 'uuid',
        hint: '复制现有对象的 metadata.uid，同名重建后须重新绑定。',
      }),
      {
        ...number('maxAgeMinutes', '完成结果有效期（分钟）', '60'),
        when: ['objectKind', 'Job'],
        hint: '1 至 10080 分钟。用于发布时，Job 须在本次下发后启动。',
      },
    ],
    '在部署主机配置专用令牌，仅授予该对象的 get 权限。',
  ),
  resource(
    'node',
    'Node Exporter',
    '检查 Linux 主机可用内存，可同时检查磁盘空间、inode 余量和挂载点是否可写。',
    [
      url('指标地址', 'https://node.example/metrics'),
      flag(
        'checkMount',
        '同时检查一个可写挂载点',
        false,
        '默认仅检查可用内存是否达到 5%。启用后，三个下限均填 1 至 100 的整数。',
      ),
      text('mountpoint', '挂载点', '/var/lib/docker', {
        format: 'mountpoint',
        limit: 256,
        when: ['checkMount', 'yes'],
        hint: '填写主机已挂载的绝对路径，如 / 或 /data。只匹配该挂载点。',
      }),
      capacityLimit('minMemoryPercent', '最低可用内存（%）', '5'),
      capacityLimit('minSpacePercent', '最低可用磁盘空间（%）', '10'),
      capacityLimit(
        'minInodesPercent',
        '最低空闲 inode（%）',
        '10',
        'inode 用尽时，即使磁盘还有空间也无法创建文件。',
      ),
      auth,
    ],
  ),
  resource('postgres', 'PostgreSQL', '通过只读连接执行 SELECT 1。', [
    text('host', '数据库主机', 'postgres.example', { format: 'host' }),
    number('port', '端口', '5432'),
    text('database', '数据库名', 'orders'),
    text('user', '只读账户', 'monitor'),
  ]),
  resource(
    'mysql',
    'MySQL',
    '使用独立账户检查 SELECT 1，无需读写业务表。',
    databaseFields('3306', '仅需登录权限。'),
  ),
  resource(
    'redis',
    'Redis',
    '验证 PING 响应，无需读取任何键。',
    databaseFields('6379', '使用仅允许 PING 的具名 ACL 账户。'),
  ),
  resource('search', 'Elasticsearch / OpenSearch', '检查集群分片健康状态。', [
    url('服务地址', 'https://search.example'),
    select('scheme', '认证方式', [
      ['Bearer', 'Bearer'],
      ['ApiKey', 'ApiKey'],
    ]),
    {
      ...select('minimum', '最低健康状态', [
        ['green', '绿色'],
        ['yellow', '黄色及以上'],
      ]),
      hint: '黄色表示部分副本尚未分配。',
    },
  ]),
  resource('tempo', 'Grafana Tempo', '通过 TraceQL 检查命中的异常链路数量。', [
    url('服务地址', 'https://tempo.example'),
    text('tenant', '租户编号', undefined, { optional: true, hint: '单租户留空。', limit: 80 }),
    {
      ...query,
      placeholder: '{ status = error }',
      hint: '填写 TraceQL 条件，勿包含密钥或用户信息。',
    },
    { ...number('windowMinutes', '时间范围（分钟）', '15'), hint: '1 至 1440 分钟。' },
    { ...number('maxTraces', '最多允许链路数', '0'), hint: '0 至 99 条，按链路去重。' },
  ]),
  resource(
    'prometheus',
    'Prometheus',
    '检查当前 PromQL 结果，或用连续窗口验收指定指标的每个样本。',
    [
      url('服务地址', 'https://metrics.example'),
      auth,
      flag('checkWindow', '连续窗口验收', false, '要求每个样本达标，部署后须完整观察一个窗口。'),
      { ...query, placeholder: 'min(up{job="orders"})', when: ['checkWindow', 'no'] },
      text('metric', '指标名称', 'up', {
        format: 'metric',
        limit: 127,
        when: ['checkWindow', 'yes'],
        hint: '填写单个指标名。复杂计算请先配置 Prometheus 记录规则。',
      }),
      text('seriesLabels', '精确标签', 'job=orders\nenvironment=live', {
        type: 'memo',
        limit: 2304,
        when: ['checkWindow', 'yes'],
        hint: '每行一个名称=值，最多 8 行。请勿填写密钥。',
      }),
      windowField('windowSeconds', '观察窗口（秒）', '300', '15 至 3600 秒。'),
      windowField(
        'maxGapSeconds',
        '最大采样间隔（秒）',
        '45',
        '3 至 300 秒，最多为窗口的三分之一。应略大于抓取周期。',
      ),
      windowField('expectedSeries', '预期序列数', '1', '1 至 32 条。缺失或新增序列都需要核对。'),
      select('operator', '通过条件', [
        ['gte', '大于或等于'],
        ['lte', '小于或等于'],
      ]),
      { ...number('threshold', '阈值', '1'), format: 'decimal' },
    ],
  ),
  resource('loki', 'Loki', '在指定时间内检查日志命中行数。', [
    url('服务地址', 'https://logs.example'),
    auth,
    { ...query, placeholder: '{service_name="orders"} |= "ERROR"' },
    number('windowMinutes', '检查窗口（分钟）', '15'),
    number('maxLines', '允许命中行数', '0'),
  ]),
  entry(hooks, 'alerts', 'Alertmanager', '告警进入事件中心，关联环境与需求。', [], generated),
  entry(hooks, 'audit', '审计采集', '专用凭据仅可读取本项目的审计事件和关联编号。', [], generated),
  entry(hooks, 'metrics', '指标采集', '为 Prometheus 提供本项目的受保护指标端点。', [], generated),
  entry(
    hooks,
    'subscription',
    '事件订阅',
    '通过签名 CloudEvents 将项目事件交给外部插件。',
    [
      slug('id', '订阅编号', 'delivery'),
      text('name', '订阅名称', '交付通知'),
      url('接收地址', 'https://hooks.example/delivery'),
      {
        id: 'events',
        title: '订阅事件',
        type: 'multi',
        options: pluginGroups.map((id) => [id, pluginLabels[id]]),
        hint: '仅发事件元数据和编号，省略业务正文。',
        initial: 'release,incident',
      },
    ],
    generated,
    true,
  ),
]
export const templateFor = (kind: string) => catalog.find((t) => t.kind === kind)
export function keyFor(template: Template, values: Inputs) {
  if (!template.repeat) return template.kind
  if (template.kind === 'dependency') return 'dependency/' + values.id
  if (template.kind === 'monitor') return 'monitor/' + values.id
  const group =
    template.kind === 'subscription'
      ? 'subscription'
      : ['manual', 'webhook'].includes(template.kind)
        ? 'environment'
        : 'resource'
  return group + '/' + values.id
}
