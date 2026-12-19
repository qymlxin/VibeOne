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

export const sampleBrief = {
  title: '订单导出',
  description: '订单下载需支持筛选',
  criteria: ['文件可用', '脱敏已生效'],
  owner: 'product',
  priority: 1 as const,
}
export const sampleDesign = {
  solution: '使用导出队列',
  validation: '原型验证正常与超时状态',
  risks: '下载需要鉴权',
}
