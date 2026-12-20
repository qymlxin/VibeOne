import { randomUUID } from 'node:crypto'
import type { Store } from '../apps/server/store.ts'
import type { Release } from '../packages/contracts/model.ts'

// This project's records and login limits stay independent of the mutable delivery demo.
export function setupFlow(config: { users: unknown[]; projects: unknown[] }, store: Store) {
  const project = 'FLOW'
  const owner = { id: 'flow_product', name: '项目负责人' }
  const members = [
    { ...owner, roles: ['product'] },
    { id: 'flow_admin', name: '项目管理员', roles: ['admin'] },
    { id: 'flow_viewer', name: '项目观察者', roles: ['viewer'] },
  ]
  config.users.push(...members.map(({ id }) => ({ id, key: 'USER_' + id.toUpperCase() })))
  config.projects.push({ id: project, name: '交付度量验证', members })
  store.atomic(() => {
    function release(rolledBack: boolean): Release {
      const at = store.now()
      return {
        id: randomUUID(),
        environment: 'private-environment',
        production: rolledBack,
        state: rolledBack ? 'rolledBack' : 'closed',
        checks: [],
        targetRevision: 'private hash',
        delivery: rolledBack ? 'webhook' : 'manual',
        at,
        createdBy: owner,
        artifact: 'private build',
        fallback: 'private fallback',
        strategy: 'private strategy',
        attempts: (rolledBack ? (['deploy', 'rollback'] as const) : (['deploy'] as const)).map(
          (action) => ({
            id: randomUUID(),
            at,
            receivedAt: at,
            state: 'succeeded',
            actor: owner,
            action,
          }),
        ),
      }
    }
    for (let i = 0; i < 23; i++) {
      const id = store.nextId(project)
      store.insert(
        project,
        'requirement',
        {
          title: '账单核对 ' + id,
          description: '内部范围与说明',
          owner: owner.id,
          createdBy: owner,
          stage: i ? 'done' : 'development',
          priority: 1,
          tasks: [],
          taskSequence: 0,
          decisions: [],
          releases: [release(!i)],
          criteria: ['内部验证明细'],
          designs: [],
          due: '2001-01-01',
        },
        id,
      )
      for (const type of i ? ['requirement.create', 'release.close'] : ['requirement.create']) {
        store.event(project, owner, {
          type,
          subject: id,
          requirement: id,
          note: 'private audit note',
        })
      }
    }
    const open = store.insert(project, 'incident', {
      requirement: 'FLOW-1',
      status: 'open',
      severity: 'critical',
      origin: 'manual',
      title: '账单链接无法访问',
      detail: '内部事件描述',
    })
    store.event(project, owner, {
      type: 'incident.report',
      subject: open.id,
      requirement: open.requirement,
      note: open.title,
    })
    const resolved = store.insert(project, 'incident', {
      status: 'resolved',
      severity: 'warning',
      origin: 'alertmanager',
      resolvedAt: store.now(),
      title: '仅收到恢复通知',
      detail: '内部事件描述',
    })
    store.event(project, owner, {
      type: 'incident.resolved',
      subject: resolved.id,
      note: resolved.title,
    })
  })
}
