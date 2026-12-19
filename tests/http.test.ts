import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { createServer } from '../apps/server/server.ts'
import { fixture, sampleBrief, testKey } from './fixtures.ts'

const host = 'local.example.org',
  origin = 'https://' + host
const headers = { host, origin, 'x-vibeone': 'web' }
const auth = (name = 'USER_ADMIN') => ({ host, authorization: 'Bearer ' + testKey(name) })
const create = { type: 'requirement.create', items: [], value: sampleBrief }

async function setup(t: TestContext) {
  const { config, store, project } = fixture(t)
  const { members } = project
  config.projects.push({ ...project, id: 'TWO', members: [members[0]!] })
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  return { app, store }
}
test('same-origin browser sessions authenticate, revoke, and isolate project membership', async (t) => {
  const { app } = await setup(t)
  const session = '/api/session'
  const workspace = '/api/projects/ONE/workspace'
  const token = testKey('USER_PRODUCT')
  const login = async (h: Record<string, string>) =>
    app.inject({ url: session, method: 'POST', headers: h, payload: { token } })
  const get = (url: string, h: Record<string, string> = { host }) =>
    app.inject({ url, method: 'GET', headers: h })
  assert.equal((await get(workspace)).statusCode, 401)
  assert.equal((await login({ host })).statusCode, 403)
  assert.equal((await login({ ...headers, origin: 'https://evil.example' })).statusCode, 403)
  assert.equal((await login({ ...headers, host: 'evil.local' })).statusCode, 403)
  const result = await login(headers)
  assert.equal(result.statusCode, 200, result.body)
  assert.deepEqual(
    result.json().projects.map((p: { id: string }) => p.id),
    ['ONE'],
  )
  const setCookie = String(result.headers['set-cookie'])
  for (const attr of ['HttpOnly', 'SameSite=Strict', 'Secure', '__Host-vibeone'])
    assert.ok(setCookie.includes(attr))
  const cookie = setCookie.split(';')[0]!
  const scope = { 'x-vibeone-session': result.json().sessionRevision }
  assert.equal((await get(workspace, { host, cookie })).statusCode, 401)
  const authorized = await get(workspace, { host, cookie, ...scope })
  assert.equal(authorized.statusCode, 200)
  assert.equal(authorized.headers['cache-control'], 'no-store')
  assert.equal(authorized.body.includes(token), false)
  assert.equal(
    (await get('/api/projects/TWO/workspace', { host, cookie, ...scope })).statusCode,
    404,
  )
  assert.equal(
    (
      await app.inject({
        url: '/api/projects/ONE/commands',
        method: 'POST',
        headers: { host, cookie },
        payload: create,
      })
    ).statusCode,
    403,
  )
  await app.inject({ url: session, method: 'DELETE', headers: { ...headers, cookie, ...scope } })
  assert.equal((await get(workspace, { host, cookie })).statusCode, 401)
})
test('HTTP commands reject untyped writes, duplicate idempotency keys, stale revisions and wrong roles', async (t) => {
  const { app, store } = await setup(t)
  const call = (payload: object, user = 'USER_ADMIN', key = randomUUID()) =>
    app.inject({
      url: '/api/projects/ONE/commands',
      method: 'POST',
      headers: { ...auth(user), 'idempotency-key': key },
      payload,
    })
  assert.equal((await call(create, 'USER_VIEWER')).statusCode, 403)
  assert.equal((await call({ ...create, actor: 'user' })).statusCode, 400)
  const key = randomUUID()
  const a = await call(create, 'USER_PRODUCT', key)
  const b = await call(create, 'USER_PRODUCT', key)
  assert.equal(a.statusCode, 200, a.body)
  assert.equal(a.body, b.body)
  assert.equal(
    (await call({ type: 'intake.add', text: 'other' }, 'USER_PRODUCT', key)).statusCode,
    409,
  )
  const update = { type: 'requirement.confirm', id: 'ONE-1', version: 1 }
  const responses = await Promise.all([call(update), call(update)])
  assert.deepEqual(responses.map((row) => row.statusCode).sort(), [200, 409])
  assert.equal(store.count('ONE', 'requirement'), 1)
  const result = await app.inject({
    url: '/api/projects/ONE/queue?kind=requirement&q=ONE-1',
    headers: auth(),
  })
  assert.equal(result.json().total, 1)
  const wrong = await app.inject({ url: '/api/projects/TWO/requirements/ONE-1', headers: auth() })
  assert.equal(wrong.statusCode, 404)
})
test('webhooks use independent credentials, raw-byte HMAC and stable CloudEvent identity', async (t) => {
  const { app, store } = await setup(t)
  const url = '/api/hooks/ONE/intake'
  const payload = {
    specversion: '1.0',
    source: 'urn:test',
    id: 'test',
    type: 'io.vibeone.intake.requested',
    data: { author: 'A', text: 'test' },
  }
  const post = (name: string) =>
    app.inject({
      method: 'POST',
      url,
      headers: { ...auth(name), 'content-type': 'application/cloudevents+json' },
      payload,
    })
  assert.equal((await post('USER_ADMIN')).statusCode, 401)
  assert.equal((await post('INTAKE_KEY')).json().duplicate, false)
  assert.equal((await post('INTAKE_KEY')).json().duplicate, true)
  const raw = JSON.stringify(
    {
      action: 'opened',
      issue: { number: 34, title: 'help', body: null, user: { login: 'me' } },
      repository: { full_name: 'org/repo' },
    },
    null,
    2,
  )
  const sig = 'sha256=' + createHmac('sha256', testKey('GITHUB_KEY')).update(raw).digest('hex')
  const send = (body: string) =>
    app.inject({
      method: 'POST',
      url: '/api/hooks/ONE/github',
      headers: {
        host,
        'x-hub-signature-256': sig,
        'x-github-event': 'issues',
        'content-type': 'application/json; charset=utf-8',
      },
      payload: body,
    })
  assert.equal((await send(raw + ' ')).statusCode, 401)
  const accepted = await send(raw)
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal(store.count('ONE', 'intake'), 2)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(
    (await app.inject({ url: '/api/projects/ONE/workspace', headers: auth('INTAKE_KEY') }))
      .statusCode,
    401,
  )
})
test('project runners only get authorized work and the owning lease can post results once', async (t) => {
  const { app, store } = await setup(t)
  const post = (url: string, payload: object, secret = 'RUNNER_KEY') =>
    app.inject({
      url,
      method: 'POST',
      headers: { ...auth(secret), 'idempotency-key': randomUUID() },
      payload,
    })
  const poll = { instance: 'runner-1', engines: ['codex'] }
  const runners = '/api/runners/ONE/'
  const commands = '/api/projects/ONE/commands'
  assert.equal((await post(runners + 'poll', poll, 'USER_ADMIN')).statusCode, 401)
  assert.equal((await post(runners + 'poll', poll)).body, 'null')
  const { id } = (await post(commands, create, 'USER_PRODUCT')).json()
  const submit = await post(
    commands,
    { type: 'run.queue', id, version: 1, role: 'analyst', engine: 'codex' },
    'USER_PRODUCT',
  )
  assert.equal(submit.statusCode, 200, submit.body)
  const job = (await post(runners + 'poll', poll)).json()
  assert.equal(job.requirement, id)
  const assignment = { id: job.id, lease: job.lease, steps: [] }
  assert.equal((await post(runners + 'heartbeat', assignment)).json().cancel, false)
  const result = { ...assignment, completion: { status: 'failed', error: 'sdk_error' } }
  assert.equal((await post(runners + 'finish', result)).json().status, 'failed')
  assert.equal((await post(runners + 'finish', result)).statusCode, 409)
  assert.equal(store.get('ONE', 'requirement', id).version, 1)
})

test('readiness probes the store, reports no internal errors and is distinct from liveness', async (t) => {
  const { app, store } = await setup(t)
  const read = (url: string) => app.inject({ url, headers: { host: 'pod.local:4318' } })
  assert.deepEqual((await read('/readyz')).json(), { status: 'ready' })
  store.db.exec('ALTER TABLE audit RENAME TO offline_for_test')
  const unavailable = await read('/readyz')
  assert.equal(unavailable.statusCode, 503)
  assert.deepEqual(unavailable.json(), { status: 'unavailable' })
  assert.equal((await read('/healthz')).statusCode, 200)
  assert.equal((await read('/api/session')).statusCode, 403)
})

test('members and service integrations behind the same proxy receive independent limits', async (t) => {
  const { app } = await setup(t)
  const login = (token: string) =>
    app.inject({ method: 'POST', url: '/api/session', payload: { token }, headers })
  for (let n = 0; n < 12; n++) assert.equal((await login('invalid-' + n)).statusCode, 401)
  assert.equal((await login('invalid-13')).statusCode, 429)
  const first = await login(testKey('USER_PRODUCT'))
  assert.equal(first.statusCode, 200, first.body)
  const cookie = String(first.headers['set-cookie']).split(';')[0]!
  const project = '/api/projects/ONE/workspace'
  const get = (headers: Record<string, string>) => app.inject({ url: project, headers })
  const a = await get({ host, cookie, 'x-vibeone-session': first.json().sessionRevision })
  assert.equal(a.statusCode, 200)
  assert.equal(a.headers['x-ratelimit-remaining'], '599')
  const b = await get(auth('USER_PRODUCT'))
  assert.equal(b.headers['x-ratelimit-remaining'], '598')
  assert.equal((await get(auth('USER_ADMIN'))).headers['x-ratelimit-remaining'], '599')
  const runner = await app.inject({
    method: 'POST',
    url: '/api/runners/ONE/poll',
    headers: auth('RUNNER_KEY'),
    payload: { instance: 'worker', engines: ['codex'] },
  })
  assert.equal(runner.statusCode, 200)
  assert.equal(runner.headers['x-ratelimit-remaining'], '599')
  assert.equal(
    (await app.inject({ url: '/readyz', headers: { host } })).headers['x-ratelimit-remaining'],
    undefined,
  )
})

test('HTTPS accepts its explicit default port without broadening Host, Origin or bearer scope', async (t) => {
  const { config, store } = fixture(t, { metricsKey: 'METRICS_KEY' })
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  const scrape = (value: string | string[], token = 'METRICS_KEY') => {
    const request: Record<string, string | string[]> = {
      host: value,
      'x-forwarded-host': host,
      authorization: 'Bearer ' + testKey(token),
    }
    return app.inject({ url: '/api/metrics/ONE', headers: request })
  }
  for (const authority of [host, host.toUpperCase(), host + ':443', host.toUpperCase() + ':443']) {
    const result = await scrape(authority)
    assert.equal(result.statusCode, 200, authority)
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.match(result.body, /vibeone_requirements/)
  }
  assert.equal((await scrape(host + ':443', 'USER_ADMIN')).statusCode, 401)
  for (const invalid of [
    'other.test',
    host + '.',
    host + ':',
    host + ':80',
    host + ':0443',
    host + ':443:443',
    host + ':8443',
    'other@' + host + ':443',
    host + ':443/',
    'example.' + host + ':443',
    host.replaceAll('.', 'x') + ':443',
    host + ',other.test',
  ]) {
    assert.equal((await scrape(invalid)).statusCode, 403, invalid)
  }
  for (const more of [host, 'other.test'])
    assert.equal((await scrape([host + ':443', more])).statusCode, 400)
  const login = (source: string) =>
    app.inject({
      url: '/api/session',
      method: 'POST',
      headers: { ...headers, host: host + ':443', origin: source },
      payload: { token: testKey('USER_ADMIN') },
    })
  assert.equal((await login(origin + ':443')).statusCode, 403)
  assert.equal((await login('https://other.test')).statusCode, 403)
  assert.equal((await login(origin)).statusCode, 200)
})

test('custom HTTPS and loopback HTTP origins keep their exact port', async (t) => {
  for (const site of [origin + ':8443', 'http://127.0.0.1:4318', 'http://localhost']) {
    const { config, store } = fixture(t)
    const app = await createServer({ config, store, origin: site })
    t.after(() => app.close())
    const url = new URL(site)
    const get = (authority: string) =>
      app.inject({ url: '/api/session', headers: { host: authority } })
    assert.equal((await get(url.host)).statusCode, 200)
    assert.equal((await get(url.hostname + ':443')).statusCode, 403)
    if (url.port) assert.equal((await get(url.hostname)).statusCode, 403)
  }
})
