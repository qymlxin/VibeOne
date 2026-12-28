import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../apps/server/config.ts'
import { readiness } from '../apps/server/readiness.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { readinessReport } from '../packages/contracts/readiness.ts'
import { fixture, settings, testKey } from './fixtures.ts'
import { quality } from './build-fixture.ts'

const origin = 'https://work.internal'
const enterprise = (url: string) => ({ provider: 'enterprise' as const, key: 'PRIVATE_BOT', url })
function deny() {
  throw Error('Readiness must not contact providers or resolve integration secrets')
}

test('the enterprise draft example blocks readiness without reading secrets or contacting the service', (t) => {
  const data = fixture(t, {
    resources: [{ ...settings().projects[0]!.resources[0], url: 'https://api.internal/ready' }],
    bot: enterprise('https://intake.example/v1/draft'),
    quality,
  })
  const { project, config, store, member } = data
  const outbound = t.mock.method(globalThis, 'fetch', deny)
  const secrets = t.mock.method(config, 'secret', deny)
  const read = () =>
    readiness(
      { project, store, member: member('admin') },
      {
        config,
        origin,
        demo: false,
        runs: { available: () => [] },
        chat: { status: () => 'disabled' },
      },
    ).checks.find((c) => c.id === 'examples')
  assert.deepEqual(read(), { id: 'examples', status: 'blocked', count: 1, total: 3 })
  for (const host of ['supplier.example.org', 'example.net', 'example.com', 'orders.invalid']) {
    project.bot = enterprise('https://' + host + ':8443/triage')
    assert.equal(read()?.count, 1)
  }
  project.bot = enterprise('https://notexample.com/intake.example/v1')
  assert.deepEqual(read(), { id: 'examples', status: 'verified', count: 0, total: 3 })
  project.bot = { provider: 'ark', key: 'PRIVATE_BOT', model: 'model.example' }
  assert.deepEqual(read(), { id: 'examples', status: 'verified', count: 0, total: 2 })
  assert.equal(outbound.mock.callCount(), 0)
  assert.equal(secrets.mock.callCount(), 0)
})

test('the administrator report counts the shared OIDC issuer and only the selected project’s draft endpoint', async (t) => {
  const outbound = t.mock.method(globalThis, 'fetch', deny)
  const admin = { id: 'owner', name: 'Private owner', roles: ['admin'] }
  const config = loadConfig(
    {
      users: [
        { id: 'owner', key: 'USER_OWNER' },
        { id: 'mapped', subject: 'private-subject' },
      ],
      oidc: {
        name: 'Private login',
        issuer: 'https://ID.EXAMPLE.NET.:8443/realms/private',
        clientId: 'private-client',
        secret: 'PRIVATE_OIDC',
      },
      projects: [
        {
          id: 'ONE',
          name: 'One',
          members: [admin, { id: 'mapped', name: 'Private', roles: ['viewer'] }],
          bot: enterprise('https://id.example.net:8443/private-draft'),
        },
        { id: 'TWO', name: 'Two', members: [admin] },
      ],
    },
    testKey,
  )
  const store = new Store(':memory:')
  const app = await createServer({ config, store, origin })
  t.after(async () => {
    await app.close()
    store.close()
  })
  const check = async (id: string) => {
    const res = await app.inject({
      url: '/api/projects/' + id + '/readiness',
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey('USER_OWNER') },
    })
    assert.equal(res.statusCode, 200)
    assert.doesNotMatch(
      res.body,
      /example\.net|private|https:|test-only|work\.internal|mapped|realms|USER_OWNER/i,
    )
    return readinessReport.parse(res.json()).checks.find((c) => c.id === 'examples')
  }
  assert.deepEqual(await check('ONE'), { id: 'examples', status: 'blocked', count: 2, total: 3 })
  assert.deepEqual(await check('TWO'), { id: 'examples', status: 'blocked', count: 1, total: 2 })
  config.oidc!.issuer = 'https://auth.example.net.internal/realms/private.invalid'
  assert.deepEqual(await check('TWO'), { id: 'examples', status: 'verified', count: 0, total: 2 })
  assert.equal(outbound.mock.callCount(), 0)
  assert.deepEqual(store.history('ONE'), [])
  assert.deepEqual(store.history('TWO'), [])
})
