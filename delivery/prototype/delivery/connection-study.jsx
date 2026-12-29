import { promFields, promInput } from './prometheus-window-study.jsx'
import { nodeFields, nodeInput } from './node-capacity-study.jsx'
import { assertions, businessInput } from './business-study.jsx'
import { templateFor } from '../../packages/contracts/catalog.ts'
import { useState } from 'react'
import {
  Moon,
  HardDrive,
  ChartSpline,
  FileBadge,
  Globe,
  Sun,
  Database,
  Layers,
  Search,
  Workflow,
  MessageSquare,
  Webhook,
  GitBranch,
  GitMerge,
  Cloud,
  Server,
  Activity,
  Bot,
  Boxes,
  Inbox,
  ClipboardList,
  GitPullRequest,
} from 'lucide-react'
import { draft } from '../../packages/contracts/connections.ts'
import { PlanTarget } from '../../apps/web/src/plan-target.tsx'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import '../../apps/web/src/form-frame.css'
import { downloadJson } from '../../apps/web/src/download.ts'
const feedback = {
  id: 'feedback',
  title: '允许人工回告业务方',
  type: 'check',
  initial: 'no',
  hint: '仅新收件生效，发送前需要逐次确认。',
}
const replyTo = {
  id: 'replyTo',
  title: '回告会话白名单',
  type: 'memo',
  when: ['feedback', 'yes'],
  hint: '限收件白名单中的会话。',
}
const chat = [
  { id: 'appId', title: '应用 ID', placeholder: 'cli_abcd1234' },
  { id: 'conversations', title: '会话白名单', hint: '每行填写一个会话编号。', type: 'memo' },
  feedback,
  replyTo,
]
const fields = [
  { id: 'id', title: '资源编号', placeholder: 'orders-api' },
  { id: 'name', title: '名称' },
  { id: 'url', title: '检查地址' },
]
const card = (section, kind, title, about, icon, fields = [], repeat = false) => ({
  kind,
  title,
  about,
  section,
  icon,
  fields,
  repeat,
  credential: '密钥由运维人员在部署主机上配置。',
})
const dataFields = [
  { id: 'id', title: '资源编号', placeholder: 'orders-api' },
  { id: 'name', title: '资源名称', placeholder: '订单服务' },
  { id: 'environment', title: '所属环境编号', placeholder: 'canary' },
  { id: 'owner', title: '负责人', placeholder: '运维组' },
]
const domain = {
  id: 'host',
  title: '已授权域名',
  placeholder: 'orders.example',
  hint: '仅填一个完整域名，不含协议、端口、路径或通配符。',
}
const domainCards = [
  {
    ...card(
      '基础设施',
      'tls',
      'TLS 证书',
      '验证网关身份，提前发现证书续期风险。',
      FileBadge,
      [
        ...dataFields,
        domain,
        {
          id: 'minDays',
          title: '最低剩余天数',
          type: 'number',
          initial: '30',
          hint: '1 至 365 天。按完整的 24 小时计算。',
        },
      ],
      true,
    ),
    credential: '仅在 443 端口验证域名及证书链，不发送业务请求。',
  },
  {
    ...card(
      '基础设施',
      'dns',
      'DNS 记录',
      '核对域名解析结果，识别新增或缺失的记录。',
      Globe,
      [
        ...dataFields,
        domain,
        {
          id: 'record',
          title: '记录类型',
          type: 'select',
          initial: 'A',
          options: [
            ['A', 'A · IPv4'],
            ['AAAA', 'AAAA · IPv6'],
            ['CNAME', 'CNAME · 别名'],
          ],
        },
        {
          id: 'expected',
          title: '预期记录值',
          type: 'memo',
          placeholder: '每行一个值，也可用英文逗号分隔',
          hint: 'A 或 AAAA 填 1 至 16 个地址，CNAME 只填一个目标域名。',
        },
      ],
      true,
    ),
    credential: '使用主机配置的 DNS 服务器，解析结果须与预期完全一致。',
  },
]
const kubeobject = {
  ...card(
    '基础设施',
    'kubeobject',
    'Kubernetes 对象',
    '只读检查 StatefulSet、DaemonSet、Job 和持久卷声明（PVC）。',
    Boxes,
    [
      ...dataFields,
      {
        id: 'objectKind',
        title: '对象类型',
        type: 'select',
        initial: 'StatefulSet',
        options: [
          ['StatefulSet', 'StatefulSet · 有状态服务'],
          ['DaemonSet', 'DaemonSet · 节点守护'],
          ['Job', 'Job · 批处理任务'],
          ['PersistentVolumeClaim', 'PVC · 持久卷声明'],
        ],
      },
      {
        id: 'url',
        title: '集群 API 源站',
        placeholder: 'https://cluster.example:6443',
        hint: '仅填 HTTPS 源站，可含端口，不带路径或查询参数。',
      },
      { id: 'namespace', title: '命名空间', placeholder: 'shop' },
      { id: 'objectName', title: '对象名称', placeholder: 'orders' },
      {
        id: 'uid',
        title: '对象 UID',
        placeholder: 'cf379db1-f332-4ba8-b3f6-ad581a25630f',
        hint: '复制现有对象的 metadata.uid，同名重建后须重新绑定。',
      },
      {
        id: 'maxAgeMinutes',
        title: '完成结果有效期（分钟）',
        type: 'number',
        initial: '60',
        hint: '1 至 10080 分钟。用于发布时，Job 须在本次下发后启动。',
        when: ['objectKind', 'Job'],
      },
    ],
    true,
  ),
  credential: '在部署主机配置专用令牌，仅授予该对象的 get 权限。',
}
const dbFields = (port, user) => [
  ...dataFields,
  {
    id: 'host',
    title: '主机域名',
    placeholder: 'db.example',
    hint: '仅通过 TLS 连接，证书必须与域名匹配。',
  },
  { id: 'port', title: '端口', type: 'number', initial: port },
  { id: 'user', title: '巡检账户', placeholder: 'monitor', hint: user },
]
const dataCards = [
  card(
    '基础设施',
    'mysql',
    'MySQL',
    '使用独立账户检查 SELECT 1，无需读写业务表。',
    Database,
    dbFields('3306', '仅需登录权限。'),
    true,
  ),
  card(
    '基础设施',
    'redis',
    'Redis',
    '验证 PING 响应，无需读取任何键。',
    Layers,
    dbFields('6379', '使用仅允许 PING 的具名 ACL 账户。'),
    true,
  ),
  card(
    '基础设施',
    'search',
    'Elasticsearch / OpenSearch',
    '检查集群分片健康状态。',
    Search,
    [
      ...dataFields,
      { id: 'url', title: '服务地址', placeholder: 'https://search.example' },
      {
        id: 'scheme',
        title: '认证方式',
        type: 'select',
        initial: 'Bearer',
        options: [
          ['Bearer', 'Bearer'],
          ['ApiKey', 'ApiKey'],
        ],
      },
      {
        id: 'minimum',
        title: '最低健康状态',
        type: 'select',
        initial: 'green',
        options: [
          ['green', '绿色'],
          ['yellow', '黄色及以上'],
        ],
        hint: '黄色表示部分副本尚未分配。',
      },
    ],
    true,
  ),
  card(
    '基础设施',
    'tempo',
    'Grafana Tempo',
    '通过 TraceQL 检查命中的异常链路数量。',
    Workflow,
    [
      ...dataFields,
      { id: 'url', title: '服务地址', placeholder: 'https://tempo.example' },
      { id: 'tenant', title: '租户编号', optional: true, hint: '单租户留空。' },
      {
        id: 'query',
        title: '查询表达式',
        type: 'memo',
        placeholder: '{ status = error }',
        hint: '填写 TraceQL 条件，勿包含密钥或用户信息。',
      },
      {
        id: 'windowMinutes',
        title: '时间范围（分钟）',
        type: 'number',
        initial: '15',
        hint: '1 至 1440 分钟。',
      },
      {
        id: 'maxTraces',
        title: '最多允许链路数',
        type: 'number',
        initial: '0',
        hint: '0 至 99 条，按链路去重。',
      },
    ],
    true,
  ),
]
const catalog = [
  ...dataCards,
  ...domainCards,
  card(
    '基础设施',
    'prometheus',
    'Prometheus',
    '检查瞬时 PromQL 或连续窗口内的全部指标样本。',
    ChartSpline,
    [...dataFields, ...promFields],
    true,
  ),
  card(
    '基础设施',
    'node',
    'Node Exporter',
    '检查 Linux 主机可用内存，可同时检查磁盘空间、inode 余量和挂载点是否可写。',
    HardDrive,
    [...dataFields, ...nodeFields],
    true,
  ),
  kubeobject,
  card(
    '基础设施',
    'dependency',
    '资源依赖',
    '登记使用方与直接依赖，辅助判断发布影响。',
    Workflow,
    [
      { id: 'id', title: '使用方资源编号', placeholder: 'gateway' },
      {
        id: 'dependsOn',
        title: '直接依赖的资源编号',
        type: 'memo',
        placeholder: 'orders-api, inventory',
        hint: '每行一项或用英文逗号分隔，最多 50 项。',
      },
    ],
    true,
  ),
  card(
    '基础设施',
    'monitor',
    '定时巡检',
    '连续未通过时创建事件，健康后自动恢复。',
    Activity,
    [
      { id: 'id', title: '资源编号', placeholder: 'orders-api' },
      {
        id: 'interval',
        title: '检查间隔',
        type: 'select',
        initial: '60',
        options: [
          ['30', '30 秒'],
          ['60', '1 分钟'],
          ['300', '5 分钟'],
          ['900', '15 分钟'],
          ['3600', '1 小时'],
        ],
      },
      {
        id: 'failures',
        title: '触发次数',
        initial: '3',
        type: 'number',
        hint: '连续未通过次数，含未知，1 至 10 次。',
      },
      {
        id: 'recoveries',
        title: '恢复次数',
        initial: '2',
        type: 'number',
        hint: '连续健康次数，1 至 10 次。',
      },
      {
        id: 'severity',
        title: '事件级别',
        type: 'select',
        initial: 'warning',
        options: [
          ['warning', '警告'],
          ['critical', '严重'],
        ],
      },
    ],
    true,
  ),
  card('业务收集', 'feishu', '飞书', '通过长连接接收指定群聊中的业务消息。', MessageSquare, chat),
  card('业务收集', 'dingtalk', '钉钉', '订阅企业应用消息，限制允许接入的会话。', Inbox, [
    ...chat,
    { id: 'robot', title: '机器人编码', when: ['feedback', 'yes'] },
  ]),
  card('业务收集', 'github', 'GitHub Issues', '将指定仓库的问题整理为需求来源。', GitBranch, [
    { id: 'repository', title: '代码仓库', placeholder: 'org/repo' },
    feedback,
  ]),
  card('业务收集', 'gitlab', 'GitLab Issues', '接收指定项目的工单。', GitPullRequest),
  card('业务收集', 'jira', 'Jira Cloud', '按站点、项目和标签筛选工单。', ClipboardList, [
    feedback,
    { id: 'cloudId', title: '云端站点编号', when: ['feedback', 'yes'] },
  ]),
  card('业务收集', 'intake', 'CloudEvents', '使用标准事件对接自有系统。', Webhook),
  { ...templateFor('bot'), icon: Bot },
  card('开发与评审', 'runner', '编码执行器', '仅允许 Codex 和 Claude Code 官方 SDK。', Bot, [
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
    { id: 'readOnly', title: '只读运行', type: 'check' },
    { id: 'budget', title: '每日执行上限', optional: true },
  ]),
  card('开发与评审', 'quality', '持续集成', '核对构建制品、源码和合并记录。', GitMerge, [
    { id: 'source', title: '构建来源' },
    { id: 'package', title: '制品包名' },
    { id: 'required', title: '必需检查', type: 'memo' },
    {
      id: 'requireMerge',
      title: '核对仓库合并记录',
      type: 'check',
      initial: 'no',
      hint: '需要独立的只读令牌，CI 需上报合并编号。',
    },
    ...[
      {
        id: 'forge',
        title: '代码平台',
        type: 'select',
        options: [
          ['github', 'GitHub'],
          ['gitlab', 'GitLab'],
        ],
        initial: 'github',
      },
      { id: 'repositoryUrl', title: '代码仓库地址', placeholder: 'https://github.com/org/orders' },
      { id: 'repositoryId', title: '仓库数字编号', type: 'number' },
      { id: 'branch', title: '目标分支', placeholder: 'main' },
    ].map((f) => ({ ...f, when: ['requireMerge', 'yes'] })),
  ]),
  card(
    '发布与网关',
    'runtime',
    '主机与网关',
    'Docker、Compose、Podman、Swarm、PM2、systemd、Supervisor、NGINX、Traefik、Caddy 和 HAProxy。',
    Boxes,
    fields,
    true,
  ),
  card(
    '发布与网关',
    'webhook',
    '签名发布环境',
    '按环境审批、发布并核对回执。',
    Server,
    fields,
    true,
  ),
  card(
    '基础设施',
    'http',
    'HTTP',
    '检查服务连通性，或验证业务响应。',
    Activity,
    [...dataFields, fields[2], { id: 'auth', type: 'check', title: '使用独立令牌' }, ...assertions],
    true,
  ),
  card('基础设施', 'kubernetes', 'Kubernetes', '验证工作负载副本与镜像摘要。', Cloud, fields, true),
  card(
    '通知与插件',
    'subscription',
    '事件订阅',
    '向外部服务发送经签名的项目事件。',
    Webhook,
    templateFor('subscription').fields,
    true,
  ),
]
export function ConnectionStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [project, choose] = useState(undefined)
  const [drafts] = useState(() => new Map())
  const key = project ? 'new/' + project : 'existing'
  const [broken, fail] = useState(false)
  const replaceMount = location.hash === '#node-replace' && !project
  const replaceProm = location.hash === '#prometheus-replace' && !project
  return (
    <main
      className="connection-study"
      style={{ maxWidth: 1010, margin: '4vh auto', padding: '0 18px' }}
    >
      <header className="section-title" style={{ marginBottom: 24 }}>
        <h1>接入配置</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      <PlanTarget Modal={Modal} current="SHOP" project={project} choose={choose} />
      <ConnectionView
        key={key}
        initial={drafts.get(key)}
        remember={(ops) => drafts.set(key, ops)}
        Modal={Modal}
        project={project ?? 'SHOP'}
        templates={
          replaceMount || replaceProm
            ? catalog.map((t) =>
                t.kind === (replaceMount ? 'node' : 'prometheus')
                  ? {
                      ...t,
                      fields: t.fields.map((f) =>
                        f.id === (replaceMount ? 'checkMount' : 'checkWindow')
                          ? { ...f, initial: 'yes' }
                          : f,
                      ),
                    }
                  : t,
              )
            : catalog
        }
        installed={
          project
            ? []
            : [
                { key: 'github', kind: 'github', label: 'orders' },
                { key: 'resource/ready', kind: 'http', label: '订单服务' },
                ...(replaceProm
                  ? [
                      {
                        key: 'resource/orders-up',
                        kind: 'prometheus',
                        label: '订单可用性 · orders-up · 连续 300 秒',
                      },
                    ]
                  : []),
                ...(replaceMount
                  ? [
                      {
                        key: 'resource/orders-volume',
                        kind: 'node',
                        label: '订单主机 · 数据盘 · orders-volume · 内存和挂载点',
                      },
                    ]
                  : []),
              ]
        }
        prepare={(template, values, installed) => {
          if (template.kind === 'http') {
            const { assertion, pointer, jsonValue, textValue, valueType, ...base } = values
            values = { ...base, ...businessInput(values) }
          }
          if (template.kind === 'prometheus') values = promInput(values)
          if (template.kind === 'node') values = nodeInput(values)
          if (template.kind === 'bot') return draft(template, values, installed)
          if (template.kind === 'kubeobject') {
            if (!/^https:\/\/[^/?#]+$/.test(values.url))
              throw Error('仅填 HTTPS 源站，可含端口，不带路径或查询参数。')
            if (!/^[a-f0-9-]{36}$/.test(values.uid))
              throw Error('请核对「对象 UID」。复制现有对象的 metadata.uid，同名重建后须重新绑定。')
            if (values.objectKind === 'Job') {
              if (
                !Number.isInteger(+values.maxAgeMinutes) ||
                +values.maxAgeMinutes < 1 ||
                +values.maxAgeMinutes > 10080
              )
                throw Error('1 至 10080 分钟。用于发布时，Job 须在本次下发后启动。')
            } else {
              values = { ...values }
              delete values.maxAgeMinutes
            }
          }
          if (
            ['tls', 'dns'].includes(template.kind) &&
            !/^[a-z0-9.-]+\.[a-z]+\.?$/i.test(values.host)
          )
            throw Error('请核对「已授权域名」。仅填一个完整域名，不含协议、端口、路径或通配符。')
          if (
            template.kind === 'tls' &&
            !/^(?:[1-9]\d?|[12]\d{2}|3[0-5]\d|36[0-5])$/.test(values.minDays)
          )
            throw Error('最低剩余天数须为 1 至 365 的整数。')
          if (template.kind === 'dns') {
            const answers = values.expected.split(/[,\n]/).map((s) => s.trim())
            if (
              (values.record === 'CNAME' && answers.length !== 1) ||
              answers.length !== new Set(answers).size
            )
              throw Error('请核对记录类型和预期记录值，勿填写重复项。')
          }
          if (values.id && !/^[a-z][a-z-]+$/.test(values.id)) throw Error('请核对资源编号。')
          if (template.kind === 'subscription' && !values.events) throw Error('请填写订阅事件。')
          if (template.kind === 'dependency' && values.dependsOn.split(/[,\n]/).includes(values.id))
            throw Error('使用方不能依赖自身。')
          return {
            action: installed ? 'replace' : 'add',
            kind: template.kind,
            key:
              installed?.key ??
              (template.kind === 'subscription'
                ? 'subscription/' + values.id
                : template.kind === 'dependency'
                  ? 'dependency/' + values.id
                  : template.repeat
                    ? 'resource/' + values.id
                    : template.kind),
            values,
          }
        }}
        review={async (list) => {
          await new Promise((r) => setTimeout(r, 280))
          if (broken) {
            fail(false)
            throw Error('试算失败，请重试。')
          }
          return {
            issues: [],
            credentials: list
              .filter((x) => x.action !== 'remove' && !['tls', 'dns'].includes(x.kind))
              .map((x) => ({
                name: 'VO_SHOP_' + x.kind.toUpperCase() + '_8E3F11',
                purpose: catalog.find((t) => t.kind === x.kind).title,
                source: ['feishu', 'bot', 'kubeobject'].includes(x.kind) ? 'operator' : 'generated',
              })),
          }
        }}
        commands="npm run connections -- plan --dir .vibeone/SHOP --from ./SHOP.connections.json"
        save={(changes) =>
          downloadJson(
            new TextEncoder().encode(JSON.stringify({ changes })),
            'SHOP.connections.json',
          )
        }
        restore={(text) => {
          try {
            const { changes } = JSON.parse(text)
            if (
              !Array.isArray(changes) ||
              changes.some((x) => !catalog.some((y) => x.kind === y.kind))
            )
              throw Error()
            return changes
          } catch {
            throw Error('请检查方案格式和项目编号。')
          }
        }}
      />
      <button className="outline" style={{ marginTop: 24 }} onClick={() => fail(true)}>
        模拟下次核对失败
      </button>
    </main>
  )
}
