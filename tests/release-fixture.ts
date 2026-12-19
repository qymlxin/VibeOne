import type { TestContext } from 'node:test'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { scenario, type WithoutRef } from './fixtures.ts'
import { buildEvent } from './build-fixture.ts'
import { acceptBuild, parseBuild } from '../apps/server/builds.ts'
import { releaseCommand } from '../apps/server/releases.ts'
export const approve = { type: 'release.decide', outcome: 'approve', reason: 'Verified' } as const
export function acceptingProbe(url: string, environment = 'stage', id = 'probe') {
  return {
    id,
    name: 'Order API',
    owner: 'Ops',
    environment,
    url,
    type: 'http',
    acceptance: { kind: 'text', expected: 'ok' },
  }
}
export function readyRelease(t: TestContext, policy: Record<string, unknown>) {
  let now = Date.now()
  const s = scenario(t, policy, () => new Date(now).toISOString())
  const { id, read, store, project, ctx, advance, change } = s
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'operator') =>
    store.atomic(() => releaseCommand(ctx(role), { ...c, id, version: read().version }))
  advance('development')
  for (const task of read().tasks)
    change({ type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR #1' }, 'developer')
  const build = acceptBuild(
    store,
    project,
    parseBuild(buildEvent(id, read().version), { 'content-type': 'application/cloudevents+json' }),
  )
  change({ type: 'review.submit', build: build.id, evidence: 'CI passed' }, 'developer')
  advance('release')
  const dispatch = () => {
    act(approve, 'reviewer')
    act({ type: 'release.dispatch' })
  }
  return {
    ...s,
    act,
    dispatch,
    latest: () => read().releases.at(-1)!,
    tick: (ms = 100) => {
      now += ms
    },
  }
}
