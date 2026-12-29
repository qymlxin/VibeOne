import { randomUUID } from 'node:crypto'
import type { Config } from '../apps/server/config.ts'
import type { Store } from '../apps/server/store.ts'
import { targetRevision } from '../apps/server/promotions.ts'
import type { Release } from '../packages/contracts/model.ts'
import { freshUrl, privateUrl } from './urls.ts'

const projects = ['VERIFYD', 'VERIFYM']
const environments = ['live', 'approval', 'draft']
export function legacySettings(project: string) {
  const roles = [
    { id: 'operator_' + project, name: '运维管理员', roles: ['admin'] },
    { id: 'reviewer_' + project, name: '林评审', roles: ['reviewer'] },
  ]
  const ready = { type: 'http', url: freshUrl + '/orders-ready', owner: '运维组' }
  return {
    id: project,
    name: '验收迁移',
    members: roles,
    environments: environments.map((id) => ({
      id,
      name: '订单生产 ' + id,
      production: true,
      delivery: 'webhook',
      checks: [id + '-ready'],
      url: privateUrl + '/fixture-' + id,
      signingKey: 'SIGN_' + project + '_' + id.toUpperCase(),
      receiptKey: 'REPLY_' + project + '_' + id.toUpperCase(),
    })),
    resources: [
      ...environments.map((environment) => ({
        ...ready,
        id: environment + '-ready',
        name: '连接检查 ' + environment,
        environment,
      })),
      {
        ...ready,
        id: 'preview-only',
        name: '测试环境检查',
        environment: 'preview',
        acceptance: { kind: 'text', expected: 'ok' },
      },
      {
        ...ready,
        id: 'orders-alt',
        name: '备用检查',
        environment: 'live',
        acceptance: { kind: 'text', expected: 'ok' },
      },
      {
        ...ready,
        id: 'orders-verify',
        name: '订单验收',
        environment: 'live',
        acceptance: { kind: 'json', pointer: '/status', expected: 'UP' },
      },
    ],
  }
}
export function addLegacySettings(config: { users: unknown[]; projects: unknown[] }) {
  for (const id of projects) {
    const next = legacySettings(id)
    config.users.push(...next.members.map(({ id }) => ({ id, key: 'USER_' + id.toUpperCase() })))
    config.projects.push(next)
  }
}

export function seedLegacy(config: Config, store: Store) {
  store.atomic(() => {
    for (const p of projects) {
      const project = config.projects.find((r) => r.id === p)!
      const owner = { id: 'operator_' + p, name: '运维管理员' }
      const at = new Date(Date.now() - 60000).toISOString()
      for (const [i, target] of project.environments.entries()) {
        const id = store.nextId(p)
        const release: Release = {
          id: randomUUID(),
          environment: target.id,
          production: true,
          delivery: 'webhook',
          state: i ? 'approved' : 'observing',
          checks: target.checks,
          targetRevision: targetRevision(project, target),
          at,
          createdBy: owner,
          artifact: 'orders:v2',
          fallback: 'orders:v1',
          strategy: '核对交易状态',
          attempts: i
            ? []
            : [
                {
                  id: randomUUID(),
                  at,
                  action: 'deploy',
                  state: 'succeeded',
                  actor: owner,
                  dispatchedAt: at,
                  receivedAt: at,
                  receivedBy: { id: 'pipeline', name: '部署流水线' },
                  evidence: '已完成',
                },
              ],
        }
        store.insert(
          p,
          'requirement',
          {
            title: '迁移验收 ' + target.id,
            description: '保留已发布的目标',
            owner: owner.id,
            createdBy: owner,
            stage: i ? 'release' : 'observation',
            priority: 1,
            tasks: [],
            taskSequence: 0,
            decisions: [],
            releases: i === 2 ? [] : [release],
            criteria: ['订单可用'],
            designs: [],
          },
          id,
        )
      }
    }
  })
}
