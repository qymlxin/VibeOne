import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import type { TestContext } from 'node:test'
import type { Permission } from '../packages/contracts/model.ts'

export const testKey = (key: string) => 'test-only-'.repeat(4) + key
export const identities = [
  'admin',
  'product',
  'developer',
  'reviewer',
  'operator',
  'viewer',
] as const
export function settings() {
  return {
    users: identities.map((id) => ({ id, key: 'USER_' + id.toUpperCase() })),
    projects: [
      {
        id: 'ONE',
        name: 'Product',
        members: identities.map((id) => ({ id, name: id, roles: [id] as Permission[] })),
        runnerKey: 'RUNNER_KEY',
        intakeKey: 'INTAKE_KEY',
        alertKey: 'ALERT_KEY',
        github: { secret: 'GITHUB_KEY', repository: 'org/repo' },
        resources: [
          {
            id: 'probe',
            type: 'http',
            name: 'API',
            owner: 'Ops',
            environment: 'stage',
            url: 'https://api.example.org/ready',
          },
        ],
        environments: [
          {
            id: 'stage',
            name: 'Staging',
            production: false,
            delivery: 'manual',
            checks: ['probe'],
          },
        ],
      },
    ],
  }
}
export function fixture(t: TestContext, patch: Record<string, unknown> = {}, clock?: () => string) {
  const input = settings()
  Object.assign(input.projects[0]!, patch)
  const config = loadConfig(input, testKey)
  const project = config.projects[0]!
  const store = new Store(':memory:', clock)
  t.after(() => store.close())
  const member = (id: Permission) => project.members.find((m) => m.id === id)!
  return { store, config, project, member }
}

export const checkpoint = { base: 'a'.repeat(40), tree: 'b'.repeat(40), files: 0 }
export const sampleBrief = {
  title: '订单导出',
  description: '订单下载需支持筛选',
  criteria: ['文件可用', '脱敏已生效'],
  owner: 'product',
  priority: 1 as const,
}
export const sampleScreen = {
  title: '选择导出内容',
  caption: '只导出可见订单。',
  kind: 'list' as const,
  fields: [{ label: '华南区', value: '12 笔' }],
  action: '创建导出',
  empty: '暂无数据',
  error: '加载超时',
}
export const sampleDesign = {
  solution: '使用导出队列',
  validation: '原型验证正常与超时状态',
  risks: '下载需要鉴权',
}

import { triage } from '../apps/server/intake.ts'
import { work } from '../apps/server/work.ts'
import type { WorkCommand } from '../packages/contracts/commands.ts'
import type { Stage } from '../packages/contracts/model.ts'

export type WithoutRef<C> = C extends unknown ? Omit<C, 'id' | 'version'> : never
export const planTasks = [
  { title: '导出接口', role: 'backend' as const, after: [] },
  { title: '下载', role: 'frontend' as const, after: [0] },
]
export function scenario(
  t: TestContext,
  patch: Record<string, unknown> = {},
  clock?: () => string,
) {
  const fixtureData = fixture(t, patch, clock)
  const { store, project, member } = fixtureData
  const ctx = (as: Permission = 'admin') => ({ store, project, member: member(as) })
  const { id } = store.atomic(() =>
    triage(ctx('product'), { type: 'requirement.create', value: sampleBrief, items: [] }),
  )
  const read = () => store.get('ONE', 'requirement', id)
  const change = (c: WithoutRef<WorkCommand>, as: Permission = 'admin', version = read().version) =>
    store.atomic(() => work(ctx(as), { id, version, ...c }))
  function advance(stage: Stage) {
    const approve = () =>
      change({ type: 'review.decide', outcome: 'approve', reason: 'Verified' }, 'reviewer')
    for (let i = 0; read().stage !== stage && i < 9; i++) {
      switch (read().stage) {
        case 'definition':
          change({ type: 'requirement.confirm' }, 'product')
          break
        case 'design':
          change({ type: 'design.save', value: sampleDesign }, 'developer')
          change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
          change({ type: 'review.submit' }, 'developer')
          break
        case 'acceptance':
          read().criteria.forEach((_, criterion) =>
            change(
              {
                type: 'review.check',
                criterion,
                verdict: 'passed',
                evidence: 'Report #' + criterion,
              },
              'reviewer',
            ),
          )
          approve()
          break
        case 'review':
        case 'codeReview':
          approve()
          break
        case 'development':
          for (const task of read().tasks)
            if (task.status !== 'done')
              change(
                { type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR #55' },
                'developer',
              )
          change({ type: 'review.submit', evidence: 'PR #55' }, 'developer')
          break
        default:
          throw Error('Unsupported transition')
      }
    }
    if (read().stage !== stage) throw Error('Stage unreachable')
  }
  return { ...fixtureData, ctx, id, read, change, advance }
}

import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'

export async function loopback(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No test port')
  return 'http://127.0.0.1:' + address.port
}
