import { randomBytes } from 'node:crypto'
import { loadConfig, type Config } from './config.ts'
import type { Stage, TaskRole, Definition } from '../../packages/contracts/model.ts'
import { Store } from './store.ts'
import { triage, receive } from './intake.ts'
import { work } from './work.ts'
import { setFavorite } from './commands.ts'
import { iterationCommand } from './iterations.ts'
import { releaseCommand } from './releases.ts'
import { resourceRevision } from './probes.ts'
import { incidentCommand } from './incidents.ts'
import { checkoutDesign, stockScreens, orderScreens } from './demo-screens.ts'
import { actor } from './context.ts'

export const people = ['林知夏', '陈舟', '许言', '苏楠', '周衡', '顾星辰']
export function demoConfig(origin: string) {
  const members = people.map((name, i) => ({
    id: 'member' + i,
    name,
    roles: [['admin', 'developer', 'developer', 'reviewer', 'operator', 'product'][i]],
  }))
  return loadConfig(
    {
      users: members.map(({ id }, i) => ({ id, key: 'DEMO_' + i })),
      projects: [
        {
          id: 'VO',
          name: '星云商城',
          members,
          resources: [
            {
              id: 'portal',
              name: '应用健康端点',
              type: 'http',
              url: origin + '/healthz',
              owner: '周衡',
              environment: 'preview',
            },
            {
              id: 'trial-http',
              name: '独立演练健康端点',
              type: 'http',
              url: origin + '/healthz',
              owner: '周衡',
              environment: 'trial',
            },
            {
              id: 'shared-data',
              type: 'http',
              name: '共享存储就绪检查',
              url: origin + '/readyz',
              owner: '周衡',
              environment: 'shared',
            },
          ],
          dependencies: [
            { id: 'portal', dependsOn: ['shared-data'] },
            { id: 'trial-http', dependsOn: ['shared-data'] },
          ],
          environments: [
            {
              id: 'trial',
              name: '独立演练',
              production: false,
              delivery: 'manual',
              checks: ['trial-http'],
            },
            {
              id: 'preview',
              name: '预发演练',
              production: false,
              delivery: 'manual',
              checks: ['portal'],
            },
          ],
        },
        { id: 'LAB', name: '空白项目', members },
      ],
    },
    () => randomBytes(32).toString('hex'),
  )
}
type Sample = [string, Stage, Definition['priority'], number, number, string, string[]]
const samples: Sample[] = [
  [
    '采购单补充变更历史',
    'done',
    3,
    4,
    7500,
    '采购人员需要快速定位每次金额变更的原因和经办人。',
    ['每次变更记录时间、经办人和差值。', '只有采购主管能查看完整历史。'],
  ],
  [
    '商品详情页图片加载优化',
    'observation',
    2,
    5,
    4500,
    '弱网用户打开商品详情页需要长时间等待首图，影响下单体验。',
    ['首图加载失败可重试。', '其余图片按需加载，减少首屏传输量。'],
  ],
  [
    '统一对账单金额精度',
    'release',
    1,
    1,
    1650,
    '财务系统与商家工作台的小数舍入规则不同，需要统一为分。',
    ['正负金额均保留两位小数。', '汇总结果与明细逐笔加总一致。'],
  ],
  [
    '商品搜索结果支持多维度排序',
    'definition',
    2,
    0,
    1440,
    '采购希望按价格、销量和上架时间对商品进行排序。',
    ['切换排序时保留关键词与筛选项。', '价格支持升序和降序。'],
  ],
  [
    '修复退款后优惠券未返还的问题',
    'acceptance',
    0,
    3,
    124,
    '部分全额退款订单没有自动退券，用户需要再次联系客服。',
    ['全额退款自动退回符合条件的券。', '同一退款重复回调只退一次。'],
  ],
  [
    '库存低于阈值时推送补货提醒',
    'design',
    2,
    4,
    65,
    '仓库希望为重点商品设置最低库存，缺货前通知采购。',
    ['按仓库配置安全库存。', '两小时内不重复提醒同一商品。'],
  ],
  [
    '商家工作台接入企业单点登录',
    'codeReview',
    1,
    2,
    26,
    '集团商家希望从统一门户直接进入工作台，降低账号维护成本。',
    ['登录后按门店映射角色。', '已停用的账号无法再次登录。'],
  ],
  [
    '移动端结算页增加地址校验',
    'review',
    2,
    1,
    12,
    '部分用户在填写地址时遗漏门牌号，导致配送失败。请在提交订单前给出明确提示。',
    ['可配送范围在提交前完成校验。', '修改地址后保留已选的优惠与支付方式。'],
  ],
  [
    '订单中心支持批量导出',
    'development',
    1,
    0,
    0,
    '运营团队在月末对账时需要逐页下载订单，耗时且容易遗漏。希望支持按当前筛选条件批量导出，并在后台查看导出进度。',
    [
      '沿用列表筛选条件，单次最多导出 5 万条订单。',
      '大文件异步生成，完成后可在导出记录中下载。',
      '敏感字段按角色脱敏，操作写入审计日志。',
    ],
  ],
]
const exportTasks: [string, TaskRole, number, number[]][] = [
  ['定义导出字段与数据权限范围', 'developer', 0, []],
  ['实现异步导出与分片写入', 'backend', 1, [0]],
  ['接入导出入口与进度反馈', 'frontend', 2, [1]],
  ['验证大数据量与权限边界', 'qa', 3, [2]],
  ['配置导出任务监控与告警', 'sre', 4, [1]],
]

// Fixtures are built through the same gates as real work. No synthetic SDK results.
export function seedDemo(file: string, config: Config) {
  const project = config.projects[0]!,
    p = project.id
  const ctx = (i = 0) => ({ store, project, member: project.members[i]! })
  const base = Date.now()
  let cursor = base
  const timestamp = () => new Date(cursor).toISOString()
  const store = new Store(file, timestamp)
  try {
    store.atomic(() => {
      if (store.count(p, 'requirement')) return
      store.db.prepare('INSERT INTO counters VALUES(?,?)').run(p, 119)
      const add = (
        source: 'feishu' | 'dingtalk' | 'github',
        externalId: string,
        author: string,
        origin: string,
        text: string,
      ) => receive(store, p, { source, externalId, author, origin, text }).id
      cursor = base - 8 * 86400000
      const selected = [
        add(
          'feishu',
          'fm1',
          '唐昕',
          '运营反馈群',
          '月末需要下载 3 万笔订单，能按当前筛选条件一次导出吗？',
        ),
        add(
          'feishu',
          'fm2',
          '沈玥',
          '运营反馈群',
          '最好导出时可以做别的事，完成后在后台下载文件。',
        ),
      ]
      const day = (offset: number) => new Date(base + offset * 86400000).toISOString().slice(0, 10)
      let cycle = iterationCommand(ctx(5), {
        type: 'iteration.create',
        value: {
          name: '订单体验 · 第 12 期',
          goal: '跟踪从采购下单到财务回款的异常，交付批量导出与退款修复。',
          start: day(-7),
          end: day(6),
        },
      })
      iterationCommand(ctx(5), {
        type: 'iteration.create',
        value: {
          name: '商户工作台 · 第 13 期',
          goal: '打通多门店登录和库存提醒，准备下一次演练。',
          start: day(7),
          end: day(20),
        },
      })
      samples.forEach(([title, stage, priority, owner, minutes, description, criteria], index) => {
        const main = index === samples.length - 1
        const latest = base - minutes * 60000
        cursor = latest - 3600000
        const due = stage === 'definition' ? day(0) : day(5 + (index % 4))
        const { id } = triage(ctx(), {
          type: 'requirement.create',
          items: main ? selected : [],
          questions:
            stage === 'definition'
              ? ['销量包含已取消和退款的订单吗？', '价格相同的商品按什么顺序展示？']
              : undefined,
          value: { title, description, criteria, owner: ctx(owner).member.id, due, priority },
        })
        const ref = () => ({ id, version: store.get(p, 'requirement', id).version })
        if (
          ['done', 'observation', 'release', 'definition', 'acceptance', 'development'].includes(
            stage,
          )
        ) {
          cycle = iterationCommand(ctx(5), { ...cycle, type: 'iteration.add', items: [ref()] })
        }
        const finish = () => {
          const item = store.get(p, 'requirement', id)
          cursor = latest
          store.save(p, 'requirement', item)
        }
        if (stage === 'definition') {
          work(ctx(), {
            ...ref(),
            type: 'requirement.answer',
            questionId: 'Q-1',
            outcome: 'answered',
            note: '只计入已支付且未全额退款的订单，使用近 30 天销量。',
          })
          finish()
          return
        }
        work(ctx(), { ...ref(), type: 'requirement.confirm' })
        cursor += 300000
        work(ctx(1), {
          ...ref(),
          type: 'design.save',
          value:
            stage === 'review'
              ? checkoutDesign(false)
              : main
                ? {
                    screens: orderScreens,
                    solution:
                      '增加导出记录页，创建任务时冻结查询条件。后台分页读取订单，每 1,000 条写入一个分片，合并后提供限时下载。创建与下载环节分别检查数据权限。',
                    validation:
                      '走查了选择筛选条件、后台生成、超限提示及文件失效 4 个原型状态。补充 5 万条数据边界用例。',
                    risks:
                      '高峰期限制并发，失败后保留状态。必要时关闭导出入口，已生成文件继续按原有效期清理。',
                  }
                : {
                    screens: stage === 'design' ? stockScreens : undefined,
                    solution:
                      title +
                      '。先核对现有接口与权限，在预发环境启用新流程，保留原流程作为回退选项。',
                    validation:
                      stage === 'design'
                        ? '待核对补货阈值、提醒预览与发送失败后的重试。'
                        : '原型已覆盖正常、空数据与异常状态。按验收标准逐项完成演练。',
                    risks: '关注错误率和响应时间，异常时回退到原流程。',
                  },
        })
        if (main)
          work(ctx(3), {
            ...ref(),
            type: 'design.verify',
            designRevision: 1,
            verdict: 'pass',
            report: { checked: 24, issues: [], navigated: true, retried: true },
            notes: '演示记录 · 已走查导出范围、文件确认与后台生成，核对了空列表和错误重试。',
          })
        if (stage === 'review') {
          work(ctx(3), {
            ...ref(),
            type: 'design.verify',
            designRevision: 1,
            verdict: 'pass',
            report: { checked: 8, issues: [], navigated: true, retried: true },
            notes: '演示记录 · 已走查地址填写、提交与错误重试。',
          })
        }
        if (stage === 'design') {
          finish()
          return
        }
        const tasks: [string, TaskRole, number, number[]][] = main
          ? exportTasks
          : [
              [criteria[0]!, 'backend', 1, []],
              [stage === 'review' ? '提交前提示地址缺项' : criteria[1]!, 'frontend', 2, [0]],
              ['验证验收条件与边界', 'qa', 3, [1]],
            ]
        tasks.forEach(([title, role, who, deps]) =>
          work(ctx(), {
            ...ref(),
            type: 'task.save',
            value: {
              title,
              role,
              owner: ctx(who).member.id,
              dependencies: deps.map((i) => 'T-' + (i + 1)),
            },
          }),
        )
        cursor += 300000
        work(ctx(1), { ...ref(), type: 'review.submit' })
        if (stage === 'review') {
          cursor += 180000
          work(ctx(3), {
            ...ref(),
            type: 'review.decide',
            outcome: 'return',
            reason:
              '修改地址后用户还要重新选券和支付方式。请保留结算草稿，并补充配送范围变化时的提示与复测。',
          })
          cursor += 600000
          work(ctx(1), { ...ref(), type: 'design.save', value: checkoutDesign(true) })
          work(ctx(2), {
            ...ref(),
            type: 'task.save',
            taskId: 'T-2',
            value: {
              title: '改址时保留优惠和支付选择，原位提示配送限制',
              role: 'frontend',
              owner: ctx(2).member.id,
              dependencies: ['T-1'],
              criterionIndices: [0, 1],
            },
          })
          work(ctx(1), {
            ...ref(),
            type: 'task.save',
            taskId: 'T-3',
            value: {
              title: '验证跨区、改址后优惠保留和弱网重试',
              role: 'qa',
              owner: ctx(3).member.id,
              dependencies: ['T-2'],
              criterionIndices: [0, 1],
            },
          })
          cursor += 300000
          work(ctx(3), {
            ...ref(),
            type: 'design.verify',
            designRevision: 2,
            verdict: 'pass',
            report: { checked: 8, issues: [], navigated: true, retried: true },
            notes: '演示记录 · 已复核保留优惠的地址编辑与跨区提示。',
          })
          cursor += 60000
          work(ctx(1), { ...ref(), type: 'review.submit' })
          finish()
          return
        }
        const approve = (reason: string) =>
          work(ctx(3), { ...ref(), type: 'review.decide', outcome: 'approve', reason })
        approve('方案与验证范围已确认，按依赖顺序实施。')
        cursor = latest - 1800000
        for (let i = 0; i < (main ? 2 : tasks.length); i++) {
          work(ctx(tasks[i]![2]), {
            ...ref(),
            type: 'task.move',
            taskId: 'T-' + (i + 1),
            status: 'done',
            evidence: '演示变更 #' + (300 + index * 10 + i) + '，按验收条件自测完成。',
          })
          cursor += 240000
        }
        if (main) {
          cursor = latest - 30000
          work(ctx(2), { ...ref(), type: 'task.move', taskId: 'T-3', status: 'doing' })
          finish()
          return
        }
        work(ctx(1), { ...ref(), type: 'review.submit', evidence: '演示变更 #' + (320 + index) })
        if (stage === 'codeReview') {
          finish()
          return
        }
        approve('代码检查已通过，进入回归测试。')
        if (stage === 'acceptance') {
          finish()
          return
        }
        criteria.forEach((_, criterion) =>
          work(ctx(3), {
            ...ref(),
            type: 'review.check',
            criterion,
            verdict: 'passed',
            evidence: '演示环境回归报告 #' + (index + 1) + '-' + (criterion + 1),
          }),
        )
        approve('演示环境验收通过。')
        releaseCommand(ctx(4), {
          ...ref(),
          type: 'release.plan',
          environment: 'preview',
          artifact: 'preview:1.' + index,
          fallback: 'preview:0.9',
          strategy: '预发演练，确认健康端点正常后结束观察。',
        })
        if (stage === 'release') {
          finish()
          return
        }
        releaseCommand(ctx(3), {
          ...ref(),
          type: 'release.decide',
          outcome: 'approve',
          reason: '确认演练目标',
        })
        releaseCommand(ctx(4), { ...ref(), type: 'release.dispatch' })
        const attempt = store.get(p, 'requirement', id).releases.at(-1)!.attempts.at(-1)!.id
        releaseCommand(ctx(4), {
          ...ref(),
          type: 'release.receipt',
          attempt,
          success: true,
          evidence: '演示项目的人工回执',
        })
        if (stage === 'done') {
          cursor = latest
          store.insert(p, 'probe', {
            resource: 'portal',
            requirement: id,
            attempt,
            resourceRevision: resourceRevision(project.resources[0]!),
            status: 'healthy',
            summary: '示例历史检查 · HTTP 200',
            startedAt: timestamp(),
            checkedBy: actor(ctx(4).member),
            latencyMs: 12,
          })
          releaseCommand(ctx(4), { ...ref(), type: 'release.close', evidence: '演示记录已结案' })
          return
        }
        finish()
      })
      // Exercise both sides of a corrective handoff without contacting a real provider.
      cursor = base - 50 * 60000
      const { id } = incidentCommand(ctx(4), {
        type: 'incident.report',
        requirement: 'VO-128',
        title: '批量导出拖慢订单查询',
        detail: '预发压测期间，月底对账批量导出时，订单列表需要 4 秒才能返回。',
        severity: 'warning',
      })
      const incident = () => ({ id, version: store.get(p, 'incident', id).version })
      cursor += 60000
      incidentCommand(ctx(4), { ...incident(), type: 'incident.acknowledge' })
      cursor += 120000
      incidentCommand(ctx(4), {
        ...incident(),
        type: 'incident.log',
        kind: 'mitigation',
        note: '把并行导出任务上限临时调为 2，观察查询延时。',
      })
      cursor += 60000
      incidentCommand(ctx(4), {
        ...incident(),
        type: 'incident.handover',
        to: ctx().member.id,
        note: '请接班同事复核 5 万笔订单并发导出时的查询耗时。',
      })
      cursor += 300000
      incidentCommand(ctx(), {
        ...incident(),
        type: 'incident.resolve',
        resolution: '两批压测的订单列表均在 500 毫秒内返回，保留临时并发上限。',
      })
      cursor += 240000
      incidentCommand(ctx(), {
        ...incident(),
        type: 'incident.review',
        impact: '仅影响预发对账演练，订单列表加载缓慢，没有丢失订单。',
        causeStatus: 'confirmed',
        cause: '导出任务与在线查询共用连接池，并发导出时没有为在线查询预留连接。',
        recovery: '使用 5 万笔订单连续复查两轮，列表查询耗时恢复至 500 毫秒以内。',
        actions: [
          { title: '将导出并发上限写入上线检查清单', owner: ctx().member.id, due: day(1) },
          { title: '为订单查询预留数据库连接并补充压测', owner: ctx(1).member.id, due: day(3) },
        ],
      })
      cursor += 180000
      incidentCommand(ctx(1), {
        ...incident(),
        type: 'incident.action',
        action: 'A-2',
        change: { kind: 'report' },
        note: '已在预发隔离导出连接池。复测 5 万笔订单时，列表查询第 95 百分位耗时为 310 毫秒。',
      })
      cursor = base - 1800000
      add(
        'github',
        'gh-231',
        '运营同事',
        '订单工单 #231',
        '优惠券明细需要展示使用时间和对应订单编号。',
      )
      cursor = base - 420000
      add('dingtalk', 'dm1', '沈玥', '财务与运营', '能否在每周一早上自动收到上周的销售汇总？')
      cursor = base - 60000
      add(
        'feishu',
        'fm3',
        '唐昕',
        '运营反馈群',
        '希望销售周报增加各渠道的订单数、退款和净收入对比。',
      )
      setFavorite(ctx(), 'VO-121', true)
      incidentCommand(ctx(4), {
        type: 'incident.report',
        requirement: 'VO-121',
        title: '商品图片加载超时',
        detail: '演练反馈，弱网下首图加载时间高于预期。',
        severity: 'warning',
      })
    })
  } finally {
    store.close()
  }
}
