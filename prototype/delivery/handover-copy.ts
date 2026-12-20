import type { Check, Decision } from '../../packages/contracts/handover.ts'

export const outcomeText: Record<Decision, string> = {
  pending: '待验',
  passed: '通过',
  blocked: '阻塞',
  excluded: '约定排除',
}
export const checkText: Record<Check, [string, string, string]> = {
  origin: [
    '交付来源',
    '用独立渠道取得的完整提交和 SHA256SUMS 指纹核对发行包，核实发布方、平台与导入后的镜像 ID。',
    'docs/guides/pilot.zh-CN.md',
  ],
  signature: [
    '签名',
    '按约定从独立来源取得可信签发人、允许的公钥和吊销策略。离线验证清单签名。',
    'docs/guides/pilot.zh-CN.md',
  ],
  components: [
    '组件',
    '核对页面第三方声明、六份工作区组件清单及约定的镜像清单。记录漏洞和许可审查依据。',
    'docs/guides/pilot.zh-CN.md',
  ],
  instance: [
    '实例',
    '验证企业独立部署、TLS、持久卷、单写进程和就绪状态，重启后读取新增记录。',
    'docs/guides/install.zh-CN.md',
  ],
  identity: [
    '身份',
    '演练登录、邀请、变权、撤权和应急访问，确认其他项目不能越权读取。',
    'docs/guides/install.zh-CN.md',
  ],
  intake: [
    '业务入口',
    '从每个获批入口重复发送测试消息或工单，核对去重、来源和会话边界。',
    'docs/guides/integration.zh-CN.md',
  ],
  drafts: [
    '需求整理',
    '核对片段、发送确认、服务地址、留存约定、草稿恢复与人工采纳。确认不会自动建单。',
    'docs/guides/intake-drafts.zh-CN.md',
  ],
  delivery: [
    '需求交付',
    '完成澄清、计划、原型验证、退回、依赖任务、独立评审、逐条验收和迭代结项。',
    'docs/guides/workflow.zh-CN.md',
  ],
  rehearsal: [
    'SDK 离线演练',
    '按所选官方引擎分别核验隔离检出和领取后取消，分开留存离线与计费记录。',
    'docs/guides/sdk-acceptance.zh-CN.md',
  ],
  coding: [
    '编码 AI',
    '只在授权的隔离仓库验证各官方 SDK 的访问、额度、取消与用量。核对无备用调用通道。',
    'docs/guides/worker-service.zh-CN.md',
  ],
  engineering: [
    '工程链路',
    '核对补丁、合并提交、构建与制品摘要，确认过期回执被拒。',
    'docs/guides/review.zh-CN.md',
  ],
  operations: [
    '部署与网关',
    '逐个演练目标和网关。核对主机、前缀、跳转、Cookie、去重、结果不明与流量回滚。单独恢复路由策略。',
    'docs/guides/runtimes.zh-CN.md',
  ],
  incidents: [
    '运维闭环',
    '验证业务检查失败会阻止结案，确认告警送达、交接、恢复和整改证据。仅向获批测试渠道回告。',
    'docs/guides/incident-review.zh-CN.md',
  ],
  continuity: [
    '业务连续性',
    '在隔离环境核验备份与恢复、旧会话失效和外发暂停。记录恢复时间、数据丢失窗口和回退决定。',
    'docs/guides/operations.zh-CN.md',
  ],
  upgrade: [
    '升级与回退',
    '在可丢弃副本演练升级，核对档案与新增记录。在隔离环境用升级前备份演练回退。',
    'docs/guides/operations.zh-CN.md',
  ],
  accountability: [
    '责任与容量',
    '核对审计连续性、留存、轮换和支持联系人，按约定峰值检查容量。',
    'docs/guides/audit.zh-CN.md',
  ],
}
export const areas: [string, Check[]][] = [
  ['来源与组件', ['origin', 'signature', 'components']],
  ['部署与权限', ['instance', 'identity']],
  ['需求与 AI', ['intake', 'drafts', 'delivery', 'rehearsal', 'coding', 'engineering']],
  ['发布与运维', ['operations', 'incidents', 'continuity', 'upgrade', 'accountability']],
]
