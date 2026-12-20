import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Webhook } from 'standardwebhooks'
import { createServer } from '../apps/server/server.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import { testKey, settings } from './fixtures.ts'

const event = JSON.parse(
  readFileSync(new URL('../deploy/examples/gitlab.json', import.meta.url), 'utf8'),
)
const binding = {
  projectId: 42,
  projectUrl: 'https://gitlab.example/orders/team/shop',
  secret: 'GITLAB_KEY',
}
const token = 'whsec_' + randomBytes(32).toString('base64')
function config(gitlab = binding, secret = token) {
  const cfg = settings()
  Object.assign(cfg.projects[0]!, { gitlab })
  return loadConfig(cfg, (name) => (name === 'GITLAB_KEY' ? secret : testKey(name)))
}
test('GitLab requires a private signing token, an explicit project and a clean HTTPS project page', () => {
  for (const projectUrl of [
    'http://gitlab.example/org/shop',
    'https://gitlab.example/org/shop/',
    'https://agent@gitlab.example/org/shop',
    'https://gitlab.example/org/shop?token=1',
    'https://gitlab.example/org/shop#heading',
    'https://gitlab.example/',
  ]) {
    assert.throws(() => config({ ...binding, projectUrl }), /Invalid config/)
  }
  for (const secret of [testKey('plaintext'), 'whsec_' + '!'.repeat(44)])
    assert.throws(() => config(binding, secret), /signing token/)
  assert.throws(() => config({ ...binding, projectId: -1 }), /Invalid config/)
  assert.equal(JSON.stringify(config()).includes(token), false)
})
test('signed GitLab work items are project-bound, deduplicated and minimized before triage', async (t) => {
  const store = new Store(':memory:')
  const host = 'shop.example'
  const app = await createServer({ store, config: config(), origin: 'https://' + host })
  t.after(async () => {
    await app.close()
    store.close()
  })
  const url = '/api/hooks/ONE/gitlab'
  const post = (
    body: unknown = event,
    options: { seconds?: number; invalidate?: boolean; secret?: string } = {},
  ) => {
    const id = randomUUID(),
      date = new Date(Date.now() + 1000 * (options.seconds ?? 0))
    const payload = JSON.stringify(body, null, 2)
    const sig = new Webhook(options.secret ?? token).sign(id, date, payload)
    return app.inject({
      url,
      method: 'POST',
      payload: payload + (options.invalidate ? ' ' : ''),
      headers: {
        host,
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': String(Math.floor(date.getTime() / 1000)),
        'webhook-signature': sig,
      },
    })
  }
  const edited = (attributes: object) => ({
    ...event,
    object_attributes: { ...event.object_attributes, ...attributes },
  })
  const unsecured = await app.inject({
    method: 'POST',
    url,
    payload: event,
    headers: { host, 'x-gitlab-token': token },
  })
  assert.equal(unsecured.statusCode, 401)
  assert.ok(!unsecured.body.includes(token))
  for (const options of [
    { invalidate: true },
    { seconds: -400 },
    { seconds: 400 },
    { secret: 'whsec_' + randomBytes(32).toString('base64') },
  ]) {
    const response = await post(event, options)
    assert.equal(response.statusCode, 401, response.body)
  }
  for (const project of [
    { ...event.project, id: 4 },
    { ...event.project, web_url: 'https://unrelated.example/orders/team/shop' },
  ]) {
    assert.equal((await post({ ...event, project })).statusCode, 403)
  }
  assert.equal((await post(edited({ project_id: 2 }))).statusCode, 403)
  for (const body of [
    edited({ confidential: true }),
    edited({ confidential: undefined }),
    edited({ action: 'close' }),
    edited({ action: 'update' }),
    { ...event, object_kind: 'work_item' },
  ]) {
    const response = await post(body)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json(), { ignored: true })
  }
  assert.equal(store.count('ONE', 'intake'), 0)
  const first = await post(edited({ url: 'https://invalid.example/', extra: 'ignored' }))
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.json().duplicate, false)
  const second = await post(edited({ action: 'reopen', title: 'a later title' }))
  assert.deepEqual(second.json(), { id: first.json().id, duplicate: true })
  const [record] = store.list('ONE', 'intake')
  assert.equal(record?.url, binding.projectUrl + '/-/issues/17')
  assert.equal(record?.author, 'ops')
  assert.equal(record?.source, 'gitlab')
  assert.equal(record?.state, 'pending')
  assert.equal(record?.text, 'Review export permissions\n\nRestrict exports to the current shop.')
  assert.ok(!JSON.stringify(record).includes('ignored'))
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  const long = await post(edited({ iid: 18, description: '你'.repeat(24500) }))
  assert.equal(long.statusCode, 200)
  assert.equal(store.history('ONE').length, 2)
  assert.ok(store.get('ONE', 'intake', long.json().id).text.length <= 24000)
  const info = await app.inject({
    url: '/api/projects/ONE/workspace',
    headers: { host, authorization: 'Bearer ' + testKey('USER_VIEWER') },
  })
  assert.ok(!info.body.includes(token) && !info.body.includes(binding.projectUrl))
  assert.equal(
    info.json().integrations.find((x: { id: string }) => x.id === 'gitlab').status,
    'configured',
  )
})
