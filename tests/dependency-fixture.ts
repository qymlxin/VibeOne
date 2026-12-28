import type { TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { executeCommand } from '../apps/server/commands.ts'
import { dependencyRevision } from '../apps/server/dependencies.ts'
import { Runs } from '../apps/server/runs.ts'
import { sampleBrief, scenario } from './fixtures.ts'
import type { Permission } from '../packages/contracts/model.ts'
import type { DependencyCommand } from '../packages/contracts/commands.ts'

export const releasePlan = {
  type: 'release.plan' as const,
  environment: 'stage',
  artifact: 'orders:v2',
  fallback: 'orders:v1',
  strategy: 'Canary',
}
export function dependencies(t: TestContext, patch: Record<string, unknown> = {}) {
  let now = Date.parse('2028-02-07T01:00:00.000Z')
  const app = scenario(t, patch, () => new Date(now).toISOString())
  const { id, store, ctx } = app
  const runs = new Runs(store)
  const post = (input: unknown, role: Permission = 'product', key: string = randomUUID()) =>
    executeCommand(ctx(role), runs, key, input)
  const create = (title = 'Permission checks') =>
    post({ type: 'requirement.create', value: { ...sampleBrief, title }, items: [] }).id
  const readItem = (key: string) => store.get('ONE', 'requirement', key)
  const ref = (key: string) => ({ id: key, version: readItem(key).version })
  const revision = (key: string) => dependencyRevision(ctx(), key)
  const add = (downstream: string, upstream: string): DependencyCommand => ({
    type: 'requirement.dependencyAdd',
    ...ref(downstream),
    upstream: ref(upstream),
    revision: revision(downstream),
    reason: 'Require agreement',
  })
  const remove = (key: string): DependencyCommand => {
    const edge = store.get('ONE', 'dependency', key)
    return {
      type: 'requirement.dependencyRemove',
      ...ref(edge.requirement),
      upstream: ref(edge.upstream),
      revision: revision(edge.requirement),
      relation: { id: key, version: edge.version },
      reason: 'Changed agreement',
    }
  }
  const withdraw = (key: string) =>
    post({ type: 'requirement.withdraw', ...ref(key), reason: 'Reconsider scope', iteration: null })
  const restore = (key: string) =>
    post({ type: 'requirement.restore', ...ref(key), reason: 'Resume' })
  const release = (payload: object, role: Permission = 'operator', key?: string) =>
    post({ ...ref(id), ...payload }, role, key)
  const tick = () => {
    now += 1000
  }
  return {
    ...app,
    runs,
    post,
    create,
    ref,
    readItem,
    revision,
    add,
    remove,
    withdraw,
    restore,
    release,
    tick,
  }
}
