import { templateFor } from '../../packages/contracts/catalog.ts'
import { useState } from 'react'
import {
  Moon,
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
  card('业务收集', 'bot', '需求整理机器人', '用企业自有接口、火山方舟或阿里云百炼起草需求。', Bot, [
    {
      id: 'provider',
      title: '服务商',
      type: 'select',
      options: [
        ['ark', '火山方舟'],
        ['bailian', '阿里云百炼'],
        ['enterprise', '企业自有接口'],
      ],
      initial: 'ark',
    },
    ...['ark', 'bailian'].map((provider) => ({
      id: 'model',
      title: '模型或推理接入点',
      when: ['provider', provider],
    })),
    { id: 'workspace', title: '百炼工作空间 ID', when: ['provider', 'bailian'] },
    {
      id: 'url',
      title: '企业整理服务地址',
      hint: '固定 HTTPS 地址，包含路径，不含令牌、查询参数或片段。仅支持需求草稿协议 v1。',
      placeholder: 'https://intake.example/v1/draft',
      when: ['provider', 'enterprise'],
    },
  ]),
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
  card('基础设施', 'http', 'HTTP', '检查服务状态与依赖可用性。', Activity, fields, true),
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
        templates={catalog}
        installed={
          project
            ? []
            : [
                { key: 'github', kind: 'github', label: 'orders' },
                { key: 'resource/ready', kind: 'http', label: '订单服务' },
              ]
        }
        prepare={(template, values, installed) => {
          if (template.kind === 'bot' && values.provider === 'enterprise') {
            if (!/^https:\/\/[a-z\d.-]+\/[A-Za-z\d/._-]+$/.test(values.url))
              throw Error('请核对企业整理服务地址。')
            values = { provider: values.provider, url: values.url }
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
              .filter((x) => x.action !== 'remove')
              .map((x) => ({
                name: 'VO_SHOP_' + x.kind.toUpperCase() + '_8E3F11',
                purpose: catalog.find((t) => t.kind === x.kind).title,
                source: ['feishu', 'bot'].includes(x.kind) ? 'operator' : 'generated',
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
