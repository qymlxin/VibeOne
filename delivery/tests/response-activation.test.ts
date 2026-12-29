import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromFile, initialize, inventory } from '../apps/server/instance.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { activateChanges, planChanges } from '../scripts/connection-changes.ts'

test('the optional response plan enables only a protected project scrape and can be rolled back', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-response-plan-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'workspace')
  const paths = initialize({ directory, project: 'SHOP', name: 'Private lab', owner: 'Operator' })
  const current = () => fromFile(paths.config, paths.secrets)
  const store = new Store(':memory:')
  t.after(() => store.close())
  async function request(key: string, status: number) {
    const app = await createServer({ store, config: current(), origin: 'https://test.example' })
    try {
      const result = await app.inject({
        url: '/api/metrics/SHOP',
        headers: { host: 'test.example', authorization: 'Bearer ' + key },
      })
      assert.equal(result.statusCode, status)
      assert.ok(!result.body.includes(key))
      assert.equal(result.body.includes('vibeone_overdue_corrective_actions'), status === 200)
    } finally {
      await app.close()
    }
  }
  const baseline = current()
  const before = baseline.projects[0]!
  const requestFile = { from: 'deploy/examples/monitoring/response.connections.json' }
  const plan = planChanges(directory, requestFile)
  assert.deepEqual(plan.issues, [])
  assert.deepEqual(plan.missing, [])
  assert.equal(plan.credentials.length, 1)
  const { name, source } = plan.credentials[0]!
  assert.equal(source, 'generated')
  assert.equal(before.metricsKey, undefined)
  assert.throws(() => activateChanges(directory, requestFile, 'unapproved'), /approval mismatch/)
  const activated = activateChanges(directory, requestFile, plan.approval)
  assert.deepEqual(activated.generated, [name])
  assert.deepEqual(current().projects[0], { ...before, metricsKey: name })
  if (process.platform !== 'win32')
    assert.equal(statSync(join(paths.secrets, name)).mode & 0o077, 0)
  const secret = current().secret(name)
  assert.ok(!JSON.stringify([plan, activated]).includes(secret))
  await request(secret, 200)
  const restore = { revision: activated.history }
  activateChanges(directory, restore, planChanges(directory, restore).approval)
  assert.deepEqual(inventory(current()), inventory(baseline))
  await request(secret, 401)
})
