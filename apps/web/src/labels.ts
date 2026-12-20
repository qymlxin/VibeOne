import type {
  Permission,
  Stage,
  Role,
  Source,
  Engine,
  RunState,
  Release,
  ResourceType,
  Resource,
  Incident,
  AuditEvent,
} from '../../../packages/contracts/model.ts'

import { businessLabel } from '../../../packages/contracts/resource-labels.ts'
import { objectLabels } from '../../../packages/contracts/kube-kinds.ts'
export const navLabels = {
  work: '需求池',
  notifications: '我的通知',
  iterations: '迭代计划',
  inbox: '收件箱',
  reviews: '待我评审',
  runs: 'AI 执行',
  usage: 'AI 用量',
  worker: '执行器接入',
  releases: '发布中心',
  flow: '交付度量',
  resources: '资源目录',
  topology: '资源依赖',
  incidents: '事件响应',
  members: '成员与权限',
  integrations: '集成与插件',
  connections: '接入配置',
  install: '安装 VibeOne',
  readiness: '交付自检',
  audit: '审计日志',
}
export type View = keyof typeof navLabels
export const tabLabels = {
  overview: '概览',
  design: '方案与评审',
  tasks: '任务',
  agents: 'AI 协作',
  delivery: '发布与运维',
  activity: '动态',
}
export type Tab = keyof typeof tabLabels
export const stagesText: Record<Stage, string> = {
  definition: '需求确认',
  design: '方案设计',
  review: '方案评审',
  development: '开发中',
  codeReview: '代码评审',
  acceptance: '测试验收',
  release: '待发布',
  observation: '上线观察',
  done: '已交付',
}
export const permissionText: Record<Permission, string> = {
  admin: '管理员',
  product: '产品负责人',
  developer: '开发人员',
  reviewer: '评审人员',
  operator: '运维人员',
  viewer: '观察者',
}
export const roleText: Record<Role, string> = {
  analyst: '产品分析',
  architect: '架构设计',
  designer: '交互设计',
  planner: '任务拆解',
  frontend: '前端开发',
  backend: '后端开发',
  developer: '全栈开发',
  reviewer: '评审工程师',
  qa: '测试工程师',
  sre: '运维工程师',
}
export const sourceText: Record<Source, string> = {
  manual: '手动',
  csv: '历史工单',
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
  cloudevents: '工单',
  incident: '运维反馈',
  feishu: '飞书',
  dingtalk: '钉钉',
  wecom: '企业微信',
}
export const engineText: Record<Engine, string> = { claude: 'Claude Code', codex: 'Codex' }
export const runText: Record<RunState, string> = {
  queued: '排队中',
  running: '执行中',
  cancelling: '正在取消',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '失败',
  succeeded: '已完成',
}
export const releaseText: Record<Release['state'], string> = {
  requested: '待审批',
  rejected: '已退回',
  approved: '待下发',
  deploying: '部署中',
  failed: '部署失败',
  observing: '观察中',
  rollbackRequested: '回滚待审批',
  rollbackApproved: '回滚待下发',
  rollingBack: '回滚中',
  rollbackFailed: '回滚失败',
  rolledBack: '已回滚',
  closed: '已交付',
  promoted: '本环境已通过',
}
export const resourceText: Record<ResourceType, string> = {
  http: 'HTTP',
  tls: 'TLS 证书',
  dns: 'DNS 记录',
  node: 'Node Exporter',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  redis: 'Redis',
  kubernetes: 'Kubernetes',
  kubeobject: 'Kubernetes 对象',
  runtime: '部署目标',
  search: 'Elasticsearch / OpenSearch',
  tempo: 'Grafana Tempo',
  prometheus: 'Prometheus',
  loki: 'Loki',
}
export function resourceKind(resource: Resource) {
  if (resource.type === 'node')
    return resourceText.node + (resource.checksMount ? ' · 内存和挂载点' : ' · 仅内存')
  if (resource.type === 'prometheus')
    return (
      resourceText.prometheus +
      (resource.windowSeconds ? ' · 连续 ' + resource.windowSeconds + ' 秒' : ' · 瞬时')
    )
  if (resource.type === 'http')
    return resource.business ? 'HTTP · ' + businessLabel(resource.business) : 'HTTP · 仅连通性'
  return resource.type === 'kubeobject' && resource.objectKind
    ? 'Kubernetes · ' + objectLabels[resource.objectKind]
    : resourceText[resource.type]
}
export const severityText: Record<Incident['severity'], string> = {
  info: '提示',
  warning: '警告',
  critical: '严重',
}
export const incidentText: Record<Incident['status'], string> = {
  open: '待处理',
  acknowledged: '处理中',
  resolved: '已解决',
}
export const taskText = { todo: '待开始', doing: '进行中', done: '已完成' }
export const probeText = { healthy: '健康', unhealthy: '异常', unknown: '未知' }
export const priorityText = ['紧急', '高', '普通', '低']
const actions: Record<string, string> = {
  'iteration.create': '新建迭代',
  'iteration.update': '调整迭代',
  'iteration.capacity': '调整任务数参考上限',
  'iteration.add': '排入需求',
  'iteration.move': '调整需求排期',
  'iteration.withdraw': '移出撤回需求',
  'iteration.receive': '接收转入需求',
  'iteration.close': '迭代结项',
  'requirement.create': '创建需求',
  'requirement.followed': '新建了跟进需求',
  'requirement.origin': '关联了原需求',
  'requirement.withdraw': '撤回需求',
  'requirement.restore': '恢复需求',
  'requirement.handover': '交接工作',
  'requirement.dependencyAdd': '添加前置依赖',
  'requirement.dependencyRemove': '解除前置依赖',
  'requirement.update': '更新需求',
  'requirement.sources': '追加来源',
  'requirement.confirm': '确认需求',
  'requirement.ask': '补充澄清问题',
  'requirement.answer': '处理澄清问题',
  'design.save': '保存设计',
  'design.verify': '原型走查',
  'proposal.adopt': '采纳协作方案与任务',
  'instance.restored': '恢复数据库',
  'run.stopped': '停止后续协作',
  'task.save': '编辑任务',
  'task.move': '更新任务',
  'task.reassign': '改派任务',
  'task.import': '采纳任务计划',
  'task.remove': '移除任务',
  'review.submit': '提交评审',
  'review.decide': '记录评审',
  'review.open': '提出评审问题',
  'review.respond': '跟进评审问题',
  'review.check': '逐项验收',
  'build.passed': '构建检查通过',
  'build.incomplete': '构建检查不完整',
  'build.failed': '构建检查失败',
  'release.rework': '发布前退回开发',
  'release.plan': '创建发布计划',
  'release.decide': '审批发布计划',
  'release.dispatch': '下发变更',
  'release.rollback': '申请回滚',
  'release.close': '确认交付',
  'release.promote': '通过环境验证',
  'release.waiting': '等待发布回执',
  'release.uncertain': '下发待核对',
  'release.supplement': '批准补充业务检查',
  'release.cancelled': '发送前撤销部署',
  'release.deploy.succeeded': '收到部署成功回执',
  'release.deploy.failed': '收到部署失败回执',
  'release.rollback.succeeded': '已确认回滚',
  'release.rollback.failed': '回滚失败',
  'incident.report': '上报事件',
  'incident.review': '发布或修订复盘',
  'incident.action': '更新整改事项',
  'incident.log': '记录事件进展',
  'incident.handover': '交接事件',
  'incident.acknowledge': '认领事件',
  'incident.resolve': '解决事件',
  'incident.link': '关联事件',
  'incident.followUp': '创建跟进收件',
  'incident.firing': '告警触发',
  'incident.resolved': '告警恢复',
  'probe.paused': '暂停定时巡检',
  'probe.resumed': '恢复定时巡检',
  'probe.healthy': '健康检查通过',
  'probe.unknown': '健康结果未知',
  'probe.unhealthy': '健康检查异常',
  'comment.add': '添加评论',
  'reply.received': '收到业务回复',
  'reply.answered': '采纳业务回复',
  'reply.excluded': '依据回复排除本期范围',
  'reply.followed': '依据回复新建跟进',
  'reply.dismissed': '忽略业务回复',
  'feedback.started': '确认发送反馈',
  'feedback.accepted': '平台已受理反馈',
  'feedback.rejected': '反馈未发出',
  'feedback.unknown': '反馈结果待核对',
  'feedback.reconciled': '人工核对反馈',
  'member.invite': '邀请成员',
  'member.roles': '调整权限',
  'member.joined': '成员加入',
  'member.disable': '停用成员',
  'member.reset': '重发邀请',
  'import.item': '导入历史工单',
  'import.complete': '完成工单导入',
  'intake.received': '收到消息',
  'intake.linked': '关联来源',
  'intake.dismiss': '忽略收件',
  'intake.restore': '恢复收件',
  'intake.draftRequested': '请求整理',
  'intake.draftReady': '草稿已生成',
  'intake.draftOutdated': '草稿来源已变化',
  'intake.draftAdopted': '核对草稿并建单',
  'intake.discardDraft': '丢弃个人草稿',
  'intake.draftFailed': '整理失败',
  'run.queued': '提交 AI 执行',
  'run.started': '开始执行',
  'run.succeeded': '完成执行',
  'run.cancel': '请求取消',
  'run.failed': '执行失败',
  'run.interrupted': '执行中断',
  'run.cancelled': '取消执行',
  'plugin.install': '安装插件',
  'plugin.update': '更新插件',
  'plugin.enable': '启用插件',
  'plugin.disable': '停用插件',
  'plugin.configure': '修改插件设置',
  'plugin.uninstall': '卸载插件',
  'plugin.retry': '重试投递',
}
export const actionText = (entry: Pick<AuditEvent, 'type'>) => actions[entry.type] ?? entry.type
export function when(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
export function age(iso: string) {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return min + ' 分钟前'
  if (min < 1440) return Math.floor(min / 60) + ' 小时前'
  if (min < 2880) return '昨天'
  return new Date(iso).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
}
export function taskAnchor(view?: string, id?: string, tab?: string, key?: string) {
  return view === 'work' && id && tab === 'tasks' && key && /^T-[1-9][0-9]{0,15}$/.test(key)
    ? key
    : undefined
}
export function route() {
  const [project, view, key, tab, anchor, rest] = location.hash.replace(/^#\/?/, '').split('/')
  const id = key && /^[A-Za-z0-9_-]+$/.test(key) ? key : undefined
  const task = rest === undefined ? taskAnchor(view, id, tab, anchor) : undefined
  return {
    project,
    view: Object.hasOwn(navLabels, view ?? '') ? (view as View) : ('work' as const),
    id,
    ...(task && { task }),
    tab: Object.hasOwn(tabLabels, tab ?? '') ? (tab as Tab) : ('overview' as const),
  }
}
