import type { CheckId, CheckState, CheckResult } from '../../../packages/contracts/readiness.ts'
export type Destination =
  | 'connections'
  | 'members'
  | 'integrations'
  | 'resources'
  | 'runs'
  | 'audit'
  | 'releases'
  | 'incidents'
  | 'inbox'
  | 'work'
  | 'reviews'
export const groups = ['基础与权限', '业务收集与 AI', '评审与发布', '运维与恢复']
export const labels: Record<CheckState, string> = {
  blocked: '阻塞',
  pending: '待验证',
  verified: '已核对',
  unused: '未启用',
}
const action: Record<Destination, string> = {
  connections: '配置接入',
  members: '成员权限',
  integrations: '集成状态',
  resources: '资源目录',
  runs: 'AI 执行',
  audit: '审计日志',
  releases: '发布中心',
  incidents: '事件响应',
  inbox: '收件箱',
  work: '需求池',
  reviews: '待我评审',
}
type Spec = [
  group: number,
  title: string,
  destination: Destination,
  fact: (count: number, total: number) => string,
  next: string,
]
const rules: Record<CheckId, Spec> = {
  https: [
    0,
    '访问地址',
    'integrations',
    (n) => (n ? '已配置 HTTPS 入口' : '当前入口使用 HTTP'),
    '对外开放前配置 HTTPS，并验证登录与代理转发。',
  ],
  people: [
    0,
    '团队分工',
    'members',
    (n, t) => n + ' / ' + t + ' 类业务职责有明确授权',
    '核对产品、开发、评审和运维分工。管理员的隐含权限不计入。',
  ],
  separation: [
    0,
    '独立审批',
    'members',
    (n) => n + ' 人可与其他执行人分开审批',
    '启用独立评审，确保能安排未参与本轮交付的评审人。',
  ],
  identity: [
    0,
    '企业身份',
    'members',
    (n, t) => n + ' / ' + t + ' 名成员已映射企业身份',
    '核对 OIDC 映射和登录策略，并使用企业账号实测。',
  ],
  examples: [
    0,
    '示例地址',
    'connections',
    (n) => n + ' 项接入使用保留示例域名',
    '替换示例域名，逐项核对真实地址与访问范围。',
  ],
  sources: [
    1,
    '渠道收件',
    'inbox',
    (n, t) => '近 7 天有收件记录的来源 ' + n + ' / ' + t,
    '从已授权的工单或消息渠道发送一条测试业务信息。',
  ],
  chat: [
    1,
    '消息连接',
    'integrations',
    (n, t) => n + ' / ' + t + ' 个聊天渠道在线',
    '核对飞书、钉钉或企业微信的应用权限、连接与会话授权。',
  ],
  drafts: [
    1,
    '需求整理',
    'inbox',
    (n) => '近 7 天成功整理 ' + n + ' 次',
    '用脱敏消息验证整理机器人，只保存人工核对的草稿。',
  ],
  runners: [
    1,
    '执行器连接',
    'runs',
    (n, t) => n + ' / ' + t + ' 个已允许引擎在线',
    '检查隔离执行器的心跳、项目权限和官方 SDK 凭据。',
  ],
  completed: [
    1,
    '实际执行',
    'runs',
    (n, t) => '近 7 天 ' + t + ' 次执行中成功 ' + n + ' 次',
    '核对失败记录。经企业授权后运行只读任务并检查结果。',
  ],
  prototype: [
    2,
    '原型走查',
    'connections',
    (n) => (n ? '已要求送审前完成原型走查' : '未强制所有需求包含原型'),
    '按项目需要配置原型校验，评审前人工检查关键状态。',
  ],
  builds: [
    2,
    '构建与合并',
    'audit',
    (n, t) => '近 7 天抽查 ' + t + ' 次构建，' + n + ' 次符合现行策略',
    '用受信任的 CI 验证当前策略，包括已启用的目录树及合并核对。',
  ],
  production: [
    2,
    '生产目标',
    'releases',
    (n, t) => t + ' 个环境中有 ' + n + ' 个签名生产目标',
    '在隔离环境演练审批、发布、签名回执和回滚。',
  ],
  deployment: [
    2,
    '下发结果',
    'releases',
    (n, t) => (!t ? '当前没有未完结的下发' : t + ' 项未完结下发中有 ' + n + ' 项结果不确定'),
    '先查流水线和当前版本，核实结果后再操作，避免重复下发。',
  ],
  probes: [
    3,
    '发布检查',
    'resources',
    (n, t) => '近 10 分钟内 ' + n + ' / ' + t + ' 项必需检查健康',
    '逐项执行发布检查。定时巡检结果不替代发布所需的手动证据。',
  ],
  schedules: [
    3,
    '周期巡检',
    'resources',
    (n, t) => n + ' / ' + t + ' 项巡检按时运行且健康',
    '检查维护、延迟和恢复后待启用的巡检。',
  ],
  incidents: [
    3,
    '待处理事件',
    'incidents',
    (n, t) => (!t ? '当前没有未解决事件' : t + ' 起未解决事件中有 ' + n + ' 起严重事件'),
    '处理严重事件并完成复查，按需创建后续需求。',
  ],
  extensions: [
    3,
    '插件投递',
    'integrations',
    (n, t) => t + ' 个订阅，' + n + ' 次投递待处理或失败',
    '检查投递队列和订阅方状态，先确认幂等再重试。',
  ],
}
const unused: Partial<Record<CheckId, [string, string, string?]>> = {
  identity: ['本实例尚未接入企业登录', '如需统一身份，在成员页准备登录方案，交由部署人员核对。'],
  sources: ['尚未配置收件渠道', '可选择企业聊天、工单系统或标准事件接入。', 'intake'],
  chat: ['尚未连接聊天渠道', '按业务需要接入飞书、钉钉或企业微信。', 'feishu'],
  drafts: ['未启用需求整理机器人', '可接入企业自有接口、火山方舟或阿里云百炼。', 'bot'],
  runners: ['尚未配置编码执行器', '选择允许的官方 SDK、权限和启动限额。', 'runner'],
  completed: ['编码执行器当前未启用', '接入后用隔离仓库验证首个只读任务。', 'runner'],
  prototype: ['当前没有强制原型走查', '可在评审规则中要求提供验证记录。', 'security'],
  builds: ['未设置构建检查', '配置受信任的 CI 和必需的质量检查。', 'quality'],
  production: ['未配置生产发布目标', '先验证测试环境，再配置签名生产目标和独立审批。', 'webhook'],
  deployment: ['暂无发布环境', '按需选择现有流水线或受管接收器。', 'webhook'],
  probes: ['发布环境尚未要求健康检查', '将健康检查资源关联到发布环境。', 'webhook'],
  schedules: ['未启用定时巡检', '为现有资源设置巡检间隔及事件触发条件。', 'monitor'],
  extensions: ['未配置事件订阅', '通过签名 Webhook 向插件发送选定事件。', 'subscription'],
}
export function details(row: CheckResult) {
  const [group, title, destination, fact, next] = rules[row.id]
  const hint =
    row.id === 'production' && row.status === 'blocked'
      ? [
          row.count + ' 个生产环境缺少独立业务检查',
          '在 HTTP 检查中设置 JSON 字段或纯文本匹配，并加入生产环境。已上线的旧计划可从发布页补充验收。',
          'http',
        ]
      : row.status === 'unused'
        ? unused[row.id]
        : undefined
  const focus = hint?.[2]
  const target = focus ? 'connections' : destination
  const prior =
    row.id === 'completed' && row.total ? '，近 7 天有 ' + row.total + ' 次历史执行' : ''
  return {
    group,
    title,
    destination: target,
    fact: hint ? hint[0] + prior : fact(row.count, row.total),
    next: hint?.[1] ?? next,
    focus,
    action: action[target],
  }
}
