import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scenario, checkpoint, loopback, type WithoutRef } from './fixtures.ts'
import { Runs } from '../apps/server/runs.ts'
import { detail } from '../apps/server/views.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { incidentCommand } from '../apps/server/incidents.ts'
import { Probes } from '../apps/server/probes.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'

test('the SRE role gets exactly the confirmed runtime summary and refuses stale consent', async (t) => {
  let now = Date.now()
  const url = await loopback(t, (_req, res) => res.writeHead(200).end('raw log: do not share'))
  const { ctx, advance, id, read, project, config, store } = scenario(
    t,
    {
      resources: [
        {
          id: 'probe',
          environment: 'stage',
          owner: 'Secret Name',
          name: 'Internal resource',
          url,
          type: 'http',
        },
      ],
    },
    () => new Date(now).toISOString(),
  )
  advance('release')
  const act = (c: WithoutRef<ReleaseCommand>) =>
    store.atomic(() => releaseCommand(ctx(), { ...c, id, version: read().version }))
  act({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'v2',
    fallback: 'v1',
    strategy: 'Verify health',
  })
  act({ type: 'release.decide', outcome: 'approve', reason: 'Verified' })
  act({ type: 'release.dispatch' })
  const attempt = read().releases.at(-1)!.attempts[0]!.id
  act({ type: 'release.receipt', attempt, success: true, evidence: 'sensitive receipt' })
  const preview = () => detail(ctx('operator'), id).runtime!
  assert.equal(detail(ctx('viewer'), id).runtime, undefined)
  const queue = new Runs(store)
  const poll = () => queue.claim(project, 'office', ['claude'])
  const request = (runtime?: string, role: 'sre' | 'qa' = 'sre') =>
    store.atomic(() =>
      queue.command(ctx('operator'), {
        type: 'run.queue',
        id,
        role,
        engine: 'claude',
        version: read().version,
        runtime,
      }),
    )
  poll()
  const none = preview()
  assert.equal(none.summary.checks[0]!.status, 'unchecked')
  assert.throws(() => request(none.digest, 'qa'), /运维角色/)
  request()
  const job = poll()!
  const data = (text: string) => JSON.parse(text.split('\n').at(-1)!)
  assert.equal(data(job.prompt).runtime, undefined)
  assert.doesNotMatch(job.prompt, /sensitive receipt|Internal resource|Secret Name/)
  queue.finish(project, {
    id: job.id,
    lease: job.lease,
    steps: [],
    completion: { status: 'succeeded', result: { summary: 'private prior advice', checkpoint } },
  })
  now += 1000
  await new Probes().run(ctx('operator'), config, 'probe')
  assert.throws(() => request(none.digest), /摘要已更新/)
  const before = preview()
  assert.equal(before.summary.checks[0]!.currentDeployment, true)
  store.atomic(() =>
    incidentCommand(ctx(), {
      type: 'incident.report',
      resource: 'probe',
      severity: 'critical',
      title: 'secret issue',
      detail: 'sensitive text',
    }),
  )
  assert.throws(() => request(before.digest), /摘要已更新/)
  const observed = preview()
  assert.equal(observed.summary.unresolved.critical, 1)
  request(observed.digest)
  const order = poll()!
  assert.deepEqual(data(order.prompt).runtime, observed.summary)
  assert.match(order.prompt, /HTTP 200/)
  assert.doesNotMatch(
    order.prompt,
    /secret issue|sensitive text|private prior advice|Secret Name|raw log|127\.0\.0\.1|sensitive receipt/,
  )
  assert.deepEqual(store.get('ONE', 'run', order.id).runtime, observed.summary)
  assert.equal('runtime' in detail(ctx(), id).runs[0]!, false)
  now += 610_000
  assert.equal(preview().summary.checks[0]!.stale, true)
  project.resources[0]!.name = 'replaced'
  assert.equal(preview().summary.checks[0]?.status, 'unchecked')
  assert.equal(store.get('ONE', 'run', order.id).runtime!.checks[0]!.status, 'healthy')
})
