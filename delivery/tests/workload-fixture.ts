import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { Permission } from '../packages/contracts/model.ts'
import type { CapacityChange } from '../packages/contracts/workload.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { currentWorkload } from '../apps/server/workload.ts'
import { iterationDetails } from '../apps/server/iteration-views.ts'
import { scenario } from './fixtures.ts'

export const sprint = {
  name: 'February',
  goal: 'Refund exports',
  start: '2028-02-01',
  end: '2028-02-15',
}
export function workloadFixture(t: TestContext, patch: Record<string, unknown> = {}) {
  const app = scenario(t, patch, () => '2028-02-02T10:00:00.000Z')
  const { store, ctx, read } = app
  const runs = new Runs(store)
  const post = (input: unknown, role: Permission = 'product', key: string = randomUUID()) =>
    executeCommand(ctx(role), runs, key, input)
  const plan = post({ type: 'iteration.create', value: sprint })
  const ref = () => ({ id: read().id, version: read().version })
  post({ type: 'iteration.add', ...plan, items: [ref()] })
  const current = (id = plan.id) => store.get('ONE', 'iteration', id)
  const team = (id = plan.id) => {
    const active = current(id)
    if (active.status !== 'open') throw new Error('Expected an open iteration')
    return currentWorkload(ctx(), active).team
  }
  const report = (id = plan.id) => iterationDetails(ctx('viewer'), id)
  const capacity = (owner: string, limit: number | null, id = plan.id): CapacityChange => ({
    type: 'iteration.capacity',
    id,
    version: current(id).version,
    owner,
    limit,
    reason: 'Review duty this week',
    stamp: report(id).workload!.stamp,
  })
  const close = (destination: unknown = 'backlog') => ({
    type: 'iteration.close',
    id: plan.id,
    version: current().version,
    snapshot: report().snapshot,
    destination,
    reason: 'Conclude the sprint',
  })
  return { ...app, ref, plan, current, post, report, capacity, runs, team, close }
}
