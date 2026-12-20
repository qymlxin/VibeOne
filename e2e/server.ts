import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from '../apps/server/server.ts'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { addWindowFixtures } from './prometheus-window-fixture.ts'
import { addNodeFixtures } from './node-capacity-fixture.ts'
import { addLegacySettings, seedLegacy } from './business-fixture.ts'
import { setupJiraCheck } from './jira-check-fixture.ts'
import { setupGitlabReplies, gitlabReadHttp } from './gitlab-reply-fixture.ts'
import { labKey, labLink } from '../tests/gitlab-replies-fixture.ts'
import { setupFeishuQuestions } from './feishu-question-fixture.ts'
import { setupExcerpts, draftLabUrl, reviewExcerpts } from './excerpt-fixture.ts'
import { setupWecom } from './wecom-fixture.ts'
import { setupFlow } from './flow-fixture.ts'
import { Monitors } from '../apps/server/monitor.ts'
import { quality } from '../tests/build-fixture.ts'
import { settings, testKey } from '../tests/fixtures.ts'
import { issuer, installIssuer } from './issuer.ts'
import { demoUrl, freshUrl, port, privateUrl } from './urls.ts'

const root = mkdtempSync(join(tmpdir(), 'vibeone-e2e-'))
const path = join(root, 'demo.sqlite')
const demoSettings = demoConfig(demoUrl)
seedDemo(path, demoSettings)
const store = new Store(path)
const secured = new Store(':memory:')
const publicDir = resolve('apps/web/dist')
const app = await createServer({
  config: demoSettings,
  store,
  origin: demoUrl,
  publicDir,
  demo: true,
})
// The delivery suite mutates the demo (including live rollback). Keep seed inspections independent.
const originalPath = join(root, 'fresh.sqlite')
const originalConfig = demoConfig(freshUrl)
seedDemo(originalPath, originalConfig)
const originalStore = new Store(originalPath)
const originalApp = await createServer({
  config: originalConfig,
  store: originalStore,
  origin: freshUrl,
  publicDir,
  demo: true,
})
originalApp.get('/orders-ready', async () => ({ status: 'UP' }))
const businessCheck = {
  url: freshUrl + '/orders-ready',
  acceptance: { kind: 'json', pointer: '/status', expected: 'UP' },
}
const cfg = settings()
await installIssuer()
Object.assign(cfg, {
  oidc: { issuer, clientId: 'browser-fixture', secret: 'OIDC_SECRET', name: '星云集团' },
  // The directory lifecycle has its own actor and keeps the production per-person login limit.
  users: [
    ...cfg.users,
    { id: 'notice_product', key: 'USER_NOTICE_PRODUCT' },
    { id: 'notice_viewer', key: 'USER_NOTICE_VIEWER' },
    { id: 'notice_reader', key: 'USER_NOTICE_READER' },
    { id: 'handoff_admin', key: 'USER_HANDOFF_ADMIN' },
    { id: 'handoff_product', key: 'USER_HANDOFF_PRODUCT' },
    { id: 'handoff_dev', key: 'USER_HANDOFF_DEV' },
    { id: 'handoff_qa', key: 'USER_HANDOFF_QA' },
    { id: 'handoff_viewer', key: 'USER_HANDOFF_VIEWER' },
    { id: 'depend_admin', key: 'USER_DEPEND_ADMIN' },
    { id: 'depend_product', key: 'USER_DEPEND_PRODUCT' },
    { id: 'depend_viewer', key: 'USER_DEPEND_VIEWER' },
    { id: 'depend_operator', key: 'USER_DEPEND_OPERATOR' },
    { id: 'withdraw_admin', key: 'USER_WITHDRAW_ADMIN' },
    { id: 'withdraw_product', key: 'USER_WITHDRAW_PRODUCT' },
    { id: 'withdraw_reviewer', key: 'USER_WITHDRAW_REVIEWER' },
    { id: 'withdraw_viewer', key: 'USER_WITHDRAW_VIEWER' },
    { id: 'coverage_admin', key: 'USER_COVERAGE_ADMIN' },
    { id: 'coverage_product', key: 'USER_COVERAGE_PRODUCT' },
    { id: 'coverage_dev', key: 'USER_COVERAGE_DEV' },
    { id: 'coverage_qa', key: 'USER_COVERAGE_QA' },
    { id: 'coverage_viewer', key: 'USER_COVERAGE_VIEWER' },
    { id: 'rework_admin', key: 'USER_REWORK_ADMIN' },
    { id: 'rework_product', key: 'USER_REWORK_PRODUCT' },
    { id: 'rework_dev', key: 'USER_REWORK_DEV' },
    { id: 'rework_qa', key: 'USER_REWORK_QA' },
    { id: 'rework_peer', key: 'USER_REWORK_PEER' },
    { id: 'rework_viewer', key: 'USER_REWORK_VIEWER' },
    { id: 'sign_admin', key: 'USER_SIGN_ADMIN' },
    { id: 'sign_product', key: 'USER_SIGN_PRODUCT' },
    { id: 'sign_dev', key: 'USER_SIGN_DEV' },
    { id: 'sign_viewer', key: 'USER_SIGN_VIEWER' },
    { id: 'roster_admin', key: 'USER_ROSTER_ADMIN' },
    ...Array.from({ length: 9 }, (_, i) => ({ id: 'roster_qa' + i, key: 'USER_ROSTER_QA' + i })),
    { id: 'staff_admin', key: 'USER_STAFF_ADMIN' },
    { id: 'staff_product', key: 'USER_STAFF_PRODUCT' },
    { id: 'staff_viewer', key: 'USER_STAFF_VIEWER' },
    { id: 'staff_dev', key: 'USER_STAFF_DEV' },
    { id: 'plan_admin', key: 'USER_PLAN_ADMIN' },
    { id: 'plan_product', key: 'USER_PLAN_PRODUCT' },
    { id: 'plan_viewer', key: 'USER_PLAN_VIEWER' },
    { id: 'import_admin', key: 'USER_IMPORT_ADMIN' },
    { id: 'import_product', key: 'USER_IMPORT_PRODUCT' },
    { id: 'import_viewer', key: 'USER_IMPORT_VIEWER' },
    { id: 'inc_admin', key: 'USER_INC_ADMIN' },
    { id: 'inc_ops', key: 'USER_INC_OPS' },
    { id: 'inc_dev', key: 'USER_INC_DEV' },
    { id: 'inc_read', key: 'USER_INC_READ' },
    { id: 'finding_admin', key: 'USER_FINDING_ADMIN' },
    { id: 'finding_qa', key: 'USER_FINDING_QA' },
    { id: 'finding_read', key: 'USER_FINDING_READ' },
    { id: 'reply_admin', key: 'USER_REPLY_ADMIN' },
    { id: 'reply_product', key: 'USER_REPLY_PRODUCT' },
    { id: 'reply_viewer', key: 'USER_REPLY_VIEWER' },
    { id: 'intake_admin', key: 'USER_INTAKE_ADMIN' },
    { id: 'intake_viewer', key: 'USER_INTAKE_VIEWER' },
    { id: 'directory_admin', key: 'USER_DIRECTORY_ADMIN' },
    { id: 'watch_admin', key: 'USER_WATCH_ADMIN' },
    { id: 'meter_admin', key: 'USER_METER_ADMIN' },
    { id: 'worker_admin', key: 'USER_WORKER_ADMIN' },
    { id: 'worker_viewer', key: 'USER_WORKER_VIEWER' },
    { id: 'audit_admin', key: 'USER_AUDIT_ADMIN' },
    { id: 'audit_observer', key: 'USER_AUDIT_OBSERVER' },
    { id: 'watch_viewer', key: 'USER_WATCH_VIEWER' },
    { id: 'employee', subject: 'staff-id' },
  ],
})
Object.assign(cfg.projects[0]!, {
  localInvitations: true,
  jira: {
    site: 'https://example.atlassian.net',
    projectId: '10007',
    projectKey: 'SHOP',
    label: 'delivery',
    secret: 'JIRA_INTAKE_KEY',
  },
  gitlab: {
    projectId: 42,
    projectUrl: 'https://gitlab.example/orders/team/shop',
    secret: 'GITLAB_KEY',
  },
  separateReviews: true,
  members: [...cfg.projects[0]!.members, { id: 'employee', name: '单点用户', roles: ['viewer'] }],
})
const trafficTarget = {
  kind: 'traefik',
  name: 'orders',
  scope: 'shop.example /api/',
  package: 'orders',
  profile: 'sha256:' + 'e'.repeat(64),
}
const pathTarget = {
  ...trafficTarget,
  name: 'store',
  scope: 'store.example /',
  profile: 'sha256:' + 'f'.repeat(64),
}
Object.assign(cfg, {
  projects: [
    ...cfg.projects,
    {
      id: 'TRACE',
      name: '交接演练',
      members: [
        { id: 'audit_admin', name: '内审管理员', roles: ['admin'] },
        { id: 'audit_observer', name: '内审观察员', roles: ['viewer'] },
      ],
    },
    {
      id: 'NOTICE',
      name: '团队提醒',
      members: [
        { id: 'notice_product', name: '陆经理', roles: ['product', 'admin'] },
        { id: 'notice_viewer', name: '冉观察', roles: ['viewer'] },
        { id: 'notice_reader', name: '周观察', roles: ['viewer'] },
      ],
    },
    {
      id: 'QUIET',
      name: '静默项目',
      members: [{ id: 'notice_product', name: '陆经理', roles: ['admin'] }],
    },
    {
      id: 'HANDOFF',
      name: '交接验证',
      localInvitations: true,
      members: [
        { id: 'handoff_admin', name: '交接管理员', roles: ['admin'] },
        { id: 'handoff_product', name: '章经理', roles: ['product'] },
        { id: 'handoff_dev', name: '陆工', roles: ['developer'] },
        { id: 'handoff_qa', name: '陆评审', roles: ['reviewer'] },
        { id: 'handoff_viewer', name: '交接观察者', roles: ['viewer'] },
      ],
    },
    {
      id: 'DEPEND',
      name: '依赖验证',
      members: [
        { id: 'depend_admin', name: '依赖管理员', roles: ['admin'] },
        { id: 'depend_product', name: '叶经理', roles: ['product'] },
        { id: 'depend_viewer', name: '陆观察', roles: ['viewer'] },
        { id: 'depend_operator', name: '郑运维', roles: ['operator'] },
      ],
      resources: [
        {
          id: 'probe',
          name: '验证环境',
          type: 'http',
          url: privateUrl + '/readyz',
          owner: '郑运维',
          environment: 'stage',
        },
      ],
      environments: [
        { id: 'stage', name: '预发布', production: false, delivery: 'manual', checks: ['probe'] },
      ],
    },
    {
      id: 'WITHDRAW',
      name: '撤回验证',
      github: {
        repository: 'Review/Orders',
        secret: 'WITHDRAW_INGRESS',
        feedback: { token: 'WITHDRAW_COMMENT' },
      },
      members: [
        { id: 'withdraw_admin', name: '撤回管理员', roles: ['admin'] },
        { id: 'withdraw_product', name: '景经理', roles: ['product'] },
        { id: 'withdraw_reviewer', name: '杜评审', roles: ['reviewer'] },
        { id: 'withdraw_viewer', name: '撤回观察', roles: ['viewer'] },
      ],
    },
    {
      id: 'COVERAGE',
      name: '验收标准关联验证',
      separateReviews: true,
      members: [
        { id: 'coverage_admin', name: '姜经理', roles: ['admin'] },
        { id: 'coverage_product', name: '刘言', roles: ['product'] },
        { id: 'coverage_dev', name: '陈舟', roles: ['developer'] },
        { id: 'coverage_qa', name: '章颖', roles: ['reviewer'] },
        { id: 'coverage_viewer', name: '观察员', roles: ['viewer'] },
      ],
    },
    {
      id: 'REWORK',
      name: '返工影响验证',
      separateReviews: true,
      members: [
        { id: 'rework_admin', name: '韩旭', roles: ['admin'] },
        { id: 'rework_product', name: '李经理', roles: ['product'] },
        { id: 'rework_dev', name: '陈舟', roles: ['developer'] },
        { id: 'rework_qa', name: '章颖', roles: ['reviewer'] },
        { id: 'rework_peer', name: '杜衡', roles: ['reviewer'] },
        { id: 'rework_viewer', name: '观察员', roles: ['viewer'] },
      ],
    },
    {
      id: 'SIGN',
      name: '送审资格演练',
      separateReviews: true,
      localInvitations: true,
      members: [
        { id: 'sign_admin', name: '林知夏', roles: ['admin'] },
        { id: 'sign_product', name: '姜经理', roles: ['product'] },
        { id: 'sign_dev', name: '陈舟', roles: ['developer'] },
        { id: 'sign_viewer', name: '评审观察', roles: ['viewer'] },
      ],
    },
    {
      id: 'ROSTER',
      name: '多人评审演练',
      members: [
        { id: 'roster_admin', name: '顾经理', roles: ['admin'] },
        ...Array.from({ length: 9 }, (_, i) => ({
          id: 'roster_qa' + i,
          name: i < 2 ? '齐明' : '评审人 ' + i,
          roles: ['reviewer'],
        })),
      ],
    },
    {
      id: 'STAFF',
      name: '团队分工验证',
      members: [
        { id: 'staff_admin', name: '分工管理员', roles: ['admin'] },
        { id: 'staff_product', name: '姜经理', roles: ['product'] },
        { id: 'staff_viewer', name: '只读成员', roles: ['viewer'] },
        { id: 'staff_dev', name: '韩旭', roles: ['developer'] },
      ],
    },
    {
      id: 'PLAN',
      name: '迭代试验',
      members: [
        { id: 'plan_admin', name: '周助理', roles: ['admin'] },
        { id: 'plan_product', name: '顾经理', roles: ['product'] },
        { id: 'plan_viewer', name: '周观察', roles: ['viewer'] },
      ],
    },
    {
      id: 'MIGRATE',
      name: '工单迁移验证',
      members: [
        { id: 'import_admin', name: '迁移管理员', roles: ['admin'] },
        { id: 'import_product', name: '迁移产品', roles: ['product'] },
        { id: 'import_viewer', name: '迁移观察者', roles: ['viewer'] },
      ],
      bot: {
        provider: 'enterprise',
        key: 'IMPORT_DRAFT',
        url: 'https://migration.team.example/v1/intake',
      },
    },
    {
      id: 'FASK',
      name: '评审协作演练',
      separateReviews: true,
      runnerKey: 'FASK_RUNNER_KEY',
      runnerPolicy: { readOnly: true, engines: ['claude'] },
      members: [
        { id: 'finding_admin', name: '方案提交人', roles: ['admin'] },
        { id: 'finding_qa', name: '独立评审', roles: ['reviewer'] },
      ],
    },
    {
      id: 'INC',
      name: '事件整改演练',
      runnerKey: 'INC_RUNNER_KEY',
      runnerPolicy: { readOnly: true, engines: ['claude', 'codex'] },
      members: [
        { id: 'inc_admin', name: '林可', roles: ['admin'] },
        { id: 'inc_ops', name: '万翔', roles: ['operator'] },
        { id: 'inc_dev', name: '刘岩', roles: ['developer'] },
        { id: 'inc_read', name: '于宁', roles: ['viewer'] },
      ],
    },
    {
      id: 'FIND',
      name: '评审问题演练',
      separateReviews: true,
      members: [
        { id: 'finding_admin', name: '方案提交人', roles: ['admin'] },
        { id: 'finding_qa', name: '独立评审', roles: ['reviewer'] },
        { id: 'finding_read', name: '评审观察', roles: ['viewer'] },
      ],
    },
    {
      id: 'REPLY',
      name: '回复接入验证',
      members: [
        { id: 'reply_admin', name: '接入管理员', roles: ['admin'] },
        { id: 'reply_product', name: '产品同事', roles: ['product'] },
        { id: 'reply_viewer', name: '业务观察员', roles: ['viewer'] },
      ],
      github: {
        repository: 'shop/orders',
        secret: 'REPLY_HOOK',
        replies: { repositoryId: 408, authors: [81], serviceId: 82 },
      },
    },
    {
      id: 'INTAKE',
      name: '收件验证',
      members: [
        { id: 'intake_admin', name: '整理员', roles: ['admin'] },
        { id: 'intake_viewer', name: '观察员', roles: ['viewer'] },
      ],
      bot: {
        provider: 'enterprise',
        key: 'PRIVATE_DRAFT',
        url: 'https://draft.team.example/v1/intake',
      },
      dingtalk: { appId: 'private-app', secret: 'PRIVATE_DING', conversations: ['a', 'b'] },
    },
    {
      id: 'ENGINE',
      name: '执行器验收',
      members: [
        { id: 'worker_admin', name: '接入人员', roles: ['admin'] },
        { id: 'worker_viewer', name: '执行器观察员', roles: ['viewer'] },
      ],
      runnerKey: 'ENGINE_RUNNER_KEY',
      runnerPolicy: { readOnly: true, engines: ['codex'] },
    },
    {
      id: 'METER',
      name: '用量测试',
      members: [{ id: 'meter_admin', name: '用量管理员', roles: ['admin'] }],
    },
    // Resuming maintenance intentionally clears the current streak for WATCH.
    ...['WATCH', 'MAP'].map((id) => ({
      id,
      name: id === 'WATCH' ? '巡检演练' : '拓扑演练',
      members: [
        { id: 'watch_admin', name: '巡检管理员', roles: ['admin'] },
        { id: 'watch_viewer', name: '巡检观察员', roles: ['viewer'] },
      ],
      resources: [
        {
          id: 'orders',
          type: 'http',
          url: privateUrl + '/readyz',
          owner: '客户运维',
          environment: 'prod',
          name: '订单服务',
        },
      ],
      monitors: [
        { id: 'orders', interval: 3600, failures: 1, recoveries: 2, severity: 'critical' },
      ],
    })),
    {
      id: 'DIRECTORY',
      name: '成员测试',
      github: {
        repository: 'Example/Desk',
        secret: 'DESK_INGRESS',
        feedback: { token: 'DESK_COMMENT' },
      },
      localInvitations: true,
      members: [{ id: 'directory_admin', name: '成员管理员', roles: ['admin'] }],
    },
    {
      id: 'IM',
      name: '镜像核验',
      quality: { ...quality, key: 'IMAGE_CI' },
      members: [
        { id: 'admin', name: 'Image Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'Image Review', roles: ['reviewer'] },
      ],
      environments: [
        {
          id: 'live',
          name: '线上集群',
          production: true,
          delivery: 'webhook',
          url: privateUrl + '/test-sink',
          signingKey: 'IMAGE_SIGN',
          receiptKey: 'IMAGE_RECEIPT',
          checks: ['orders', 'orders-business'],
        },
        {
          id: 'edge',
          name: '线上网关',
          production: true,
          delivery: 'webhook',
          url: privateUrl + '/edge-sink',
          signingKey: 'EDGE_SIGN',
          receiptKey: 'EDGE_RECEIPT',
          checks: ['traffic', 'web'],
        },
        {
          id: 'routes',
          name: '多路径网关',
          production: true,
          delivery: 'webhook',
          url: privateUrl + '/paths-sink',
          signingKey: 'PATHS_SIGN',
          receiptKey: 'PATHS_RECEIPT',
          checks: ['routes-read', 'routes-web'],
        },
      ],
      resources: [
        {
          id: 'orders-business',
          name: '订单接口',
          owner: 'Ops',
          environment: 'live',
          type: 'http',
          ...businessCheck,
        },
        {
          id: 'routes-read',
          name: '多路径检查',
          owner: 'Ops',
          environment: 'routes',
          type: 'runtime',
          bearer: 'PATHS_READ',
          target: pathTarget,
          url: privateUrl + '/paths-read',
        },
        {
          id: 'routes-web',
          name: '独立业务检查',
          owner: 'Ops',
          environment: 'routes',
          type: 'http',
          ...businessCheck,
        },
        {
          id: 'traffic',
          name: '分流检查',
          owner: 'Ops',
          environment: 'edge',
          type: 'runtime',
          bearer: 'EDGE_READ',
          target: trafficTarget,
          url: privateUrl + '/edge-read',
        },
        {
          id: 'web',
          name: '业务探针',
          owner: 'Ops',
          environment: 'edge',
          type: 'http',
          ...businessCheck,
        },
        {
          id: 'orders',
          name: '订单集群',
          type: 'kubernetes',
          environment: 'live',
          owner: 'Ops',
          bearer: 'IMAGE_READ',
          url: privateUrl,
          namespace: 'shop',
          deployment: 'orders',
          image: {
            uid: '348811a6-b9cf-4ca4-8699-731652a8cbfb',
            container: 'api',
            repository: 'registry.example/shop/orders',
          },
        },
      ],
    },
    {
      id: 'GT',
      name: '构建源码核对',
      quality: {
        ...quality,
        key: 'TREE_CI',
        requireRunnerTree: true,
        merge: {
          provider: 'github',
          projectId: 88,
          projectUrl: 'https://github.com/Example/orders',
          branch: 'main',
          token: 'MERGE_READ',
        },
      },
      runnerKey: 'TREE_RUNNER',
      members: [
        { id: 'admin', name: 'GT Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'GT Review', roles: ['reviewer'] },
      ],
    },
    {
      id: 'RD',
      name: '团队试点',
      runnerKey: 'RD_RUNNER',
      runnerPolicy: { engines: ['codex'], readOnly: true, dailyStarts: 2, monthlyStarts: 9 },
      members: [
        { id: 'admin', name: 'RD Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'RD Review', roles: ['reviewer'] },
      ],
    },
    {
      ...cfg.projects[0],
      id: 'CI',
      name: '订单构建',
      separateReviews: false,
      quality,
      promotionPath: ['stage', 'final'],
      environments: ['stage', 'final'].map((id) => ({
        id,
        name: id === 'stage' ? '预发演练' : '最终演练',
        production: false,
        checks: [id + '-ready'],
        delivery: 'manual',
      })),
      resources: ['stage', 'final'].map((environment) => ({
        id: environment + '-ready',
        name: '就绪检查',
        type: 'http',
        url: privateUrl + '/readyz',
        owner: 'admin',
        environment,
      })),
      runnerKey: undefined,
      intakeKey: undefined,
      alertKey: undefined,
      github: undefined,
      gitlab: undefined,
      jira: undefined,
      members: [
        { id: 'admin', name: 'CI Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'CI Review', roles: ['reviewer'] },
      ],
    },
  ],
})
// This fixture never reaches a real provider. The first send loses its receipt.
let submissions = 0
setupFlow(cfg, secured)
addNodeFixtures(cfg, originalApp, secured)
addWindowFixtures(cfg, originalApp, secured)
addLegacySettings(cfg)
setupWecom(cfg, secured)
setupExcerpts(cfg, secured)
const askLab = await setupFeishuQuestions(cfg, secured)
setupGitlabReplies(cfg)
setupJiraCheck(cfg)
const privateConfig = loadConfig(cfg, (key) =>
  key === 'GITLAB_KEY'
    ? 'whsec_' + Buffer.alloc(32, 7).toString('base64')
    : key === labLink.secret
      ? labKey(key)
      : testKey(key),
)
seedLegacy(privateConfig, secured)
secured.atomic(() => {
  for (let i = 0; i < 513; i++)
    secured.event(
      'TRACE',
      { id: 'audit_admin', name: '内审管理员' },
      { type: 'probe.checked', subject: 'check-' + (i + 1), note: 'private note ' + i },
    )
  const project = privateConfig.projects.find((p) => p.id === 'INTAKE')!
  for (const [i, text] of [
    '门店经理能导出账单',
    '另一会话的内部讨论',
    '退款行需要保留并显示负数',
  ].entries()) {
    receiveVerified(secured, project, {
      source: 'dingtalk',
      externalId: 'm-' + i,
      author: ['方雪', '何钰', '程经理'][i]!,
      text,
      origin: '采购与仓库',
      chat: { address: i === 1 ? 'b' : 'a' },
    })
  }
})
secured.atomic(() => {
  const at = Date.now() - 1000
  for (const [i, elapsed] of [0, 1, 3, 4, 5, 8, 20, 32, 48, 55, 68, 88].entries()) {
    const startedAt = new Date(at - elapsed * 86400000).toISOString()
    secured.insert('METER', 'run', {
      requirement: 'METER-2',
      revision: 1,
      engine: i % 2 ? 'codex' : 'claude',
      role: i % 3 ? 'developer' : 'qa',
      instruction: 'private note',
      requester: { id: 'meter_admin', name: '用量管理员' },
      status: i === 0 ? 'failed' : 'succeeded',
      startedAt,
      finishedAt: startedAt,
      steps: [],
      ...(i === 0
        ? { error: 'sdk_error' }
        : { result: { summary: 'confidential', usage: { input: 10127 * i, output: 507 * i } } }),
    })
  }
})
const monitors = new Monitors(secured, privateConfig, {
  scheduled: async () => ({ status: 'unhealthy', summary: 'HTTP 503', latencyMs: 35 }),
})
monitors.tick()
await monitors.drain()
const access = await createServer({
  gitlabReadHttp,
  draftHttp: async (url, init) => {
    if (String(url) === draftLabUrl) return reviewExcerpts(init)
    const raw = JSON.parse(String(init?.body))
    if (
      String(url) !== 'https://draft.team.example/v1/intake' ||
      new Headers(init?.headers).get('authorization') !== 'Bearer ' + testKey('PRIVATE_DRAFT') ||
      JSON.stringify(raw.messages) !==
        JSON.stringify(['门店经理能导出账单', '退款行需要保留并显示负数'])
    )
      return new Response('private draft upstream error', { status: 422 })
    return Response.json({
      request: raw.request,
      format: raw.format,
      draft: {
        title: '按门店导出账单',
        description: '每月由本店负责人核对账单。',
        criteria: ['能导出本店账单', '保留退款负数'],
        questions: ['金额是否保留两位小数？'],
      },
      references: [[1], [2]],
    })
  },
  mergeHttp: async (input, init) => {
    if (
      new Headers(init?.headers).get('authorization') !== 'Bearer ' + testKey('MERGE_READ') ||
      !String(input).startsWith('https://api.github.com/repos/Example/orders/pulls/')
    )
      throw Error()
    const number = Number(String(input).split('/').at(-1))
    if (number === 90) return new Response('', { status: 403 })
    const repo = { id: 88, html_url: 'https://github.com/Example/orders' }
    return Response.json({
      number,
      state: 'closed',
      merged: true,
      merged_at: '2026-11-12T03:01:11Z',
      title: '[GT-1] Verified merge',
      head: { repo },
      base: { repo, ref: 'main' },
      html_url: repo.html_url + '/pull/' + number,
      merge_commit_sha: (number === 91 ? 'b' : 'a').repeat(40),
    })
  },
  feedbackHttp: async (input, init) => {
    if (String(input).startsWith('https://open.feishu.cn/')) return askLab.send(input, init)
    if (
      new Headers(init?.headers).get('Authorization') ===
      'Bearer ' + testKey('WITHDRAW_COMMENT')
    ) {
      const issue = 'https://api.github.com/repos/Review/Orders/issues/451'
      if (String(input) === issue)
        return Response.json({
          id: 704,
          number: 451,
          html_url: 'https://github.com/Review/Orders/issues/451',
          locked: false,
        })
      if (
        String(input) === issue + '/comments' &&
        JSON.parse(String(init?.body)).body.startsWith('【VibeOne · WITHDRAW-')
      )
        return Response.json({ id: 774, issue_url: issue }, { status: 201 })
      throw Error('Unexpected local reply')
    }
    const url = 'https://api.github.com/repos/Example/Desk/issues/12'
    if (new Headers(init?.headers).get('Authorization') !== 'Bearer ' + testKey('DESK_COMMENT'))
      throw Error()
    if (String(input) === url)
      return Response.json({
        id: 55,
        number: 12,
        html_url: 'https://github.com/Example/Desk/issues/12',
        locked: false,
      })
    if (
      String(input) !== url + '/comments' ||
      JSON.parse(String(init?.body)).body.indexOf('【VibeOne · DIRECTORY-') !== 0
    )
      throw Error()
    submissions++
    if (submissions === 1) throw Error('Lost receipt')
    return Response.json({ id: 5550 + submissions, issue_url: url }, { status: 201 })
  },
  config: privateConfig,
  store: secured,
  origin: privateUrl,
  publicDir,
})
access.addHook('onResponse', async (req, reply) => {
  if (req.method === 'POST' && reply.statusCode === 200) await askLab.afterSend(req.url)
})
access.get('/paths-read', async (req, reply) => {
  if (req.headers.authorization !== 'Bearer ' + testKey('PATHS_READ')) return reply.code(403).send()
  const { candidate } = req.query as { candidate?: string }
  const version = (digest: string, shift: boolean) => ({
    digest,
    stripPrefixes: ['/orders/'],
    routes: [
      { prefix: '/catalog/', traffic: [{ pool: 'cache', weight: 100 }] },
      {
        prefix: '/orders/',
        traffic: shift
          ? [
              { pool: 'blue', weight: 75 },
              { pool: 'green', weight: 25 },
            ]
          : [{ pool: 'blue', weight: 100 }],
      },
      { prefix: '/orders/admin/', traffic: [{ pool: 'internal', weight: 100 }] },
    ],
  })
  return {
    target: pathTarget,
    healthy: true,
    current: version('sha256:' + 'a'.repeat(64), false),
    candidate: candidate ? version(candidate, true) : undefined,
  }
})
access.get('/edge-read', async (req, reply) => {
  if (req.headers.authorization !== 'Bearer ' + testKey('EDGE_READ')) return reply.code(403).send()
  const { candidate } = req.query as { candidate?: string }
  return {
    target: trafficTarget,
    healthy: true,
    current: {
      digest: 'sha256:' + 'a'.repeat(64),
      traffic: [{ pool: 'blue', weight: 100 }],
      stripPrefixes: ['/api/'],
    },
    candidate: candidate
      ? {
          digest: candidate,
          stripPrefixes: ['/api/'],
          traffic: [
            { pool: 'blue', weight: 80 },
            { pool: 'green', weight: 20 },
          ],
        }
      : undefined,
  }
})
access.get('/apis/apps/v1/namespaces/shop/deployments/orders', async (req, reply) => {
  if (req.headers.authorization !== 'Bearer ' + testKey('IMAGE_READ')) return reply.code(403).send()
  return {
    kind: 'Deployment',
    metadata: {
      uid: '348811a6-b9cf-4ca4-8699-731652a8cbfb',
      name: 'orders',
      namespace: 'shop',
      generation: 7,
    },
    spec: {
      replicas: 2,
      template: {
        spec: {
          containers: [
            { name: 'api', image: 'registry.example/shop/orders@sha256:' + 'a'.repeat(64) },
          ],
        },
      },
    },
    status: {
      observedGeneration: 7,
      replicas: 2,
      updatedReplicas: 2,
      readyReplicas: 2,
      availableReplicas: 2,
    },
  }
})
async function cleanup() {
  await Promise.all([app.close(), access.close(), originalApp.close()])
  originalStore.close()
  store.close()
  secured.close()
  rmSync(root, { recursive: true, force: true })
}
try {
  await originalApp.listen({ port: port + 2, host: '127.0.0.1' })
  await access.listen({ port: port + 1, host: '127.0.0.1' })
  await app.listen({ port, host: '127.0.0.1' })
} catch (e) {
  await cleanup()
  throw e
}
process.once('SIGTERM', cleanup)
process.once('SIGINT', cleanup)
