import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { identityPlan } from '../packages/contracts/identity-plan.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { identityReview, applyIdentity } from '../scripts/identity-setup.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
const first = {
  format: 1,
  action: 'connect',
  project: 'ONE',
  accounts: ['owner'],
  origin: 'https://work.example.org',
  issuer: 'https://identity.example.org/realms/shop',
  clientId: 'shop-ui',
  name: 'Company',
  method: 'client_secret_basic',
}
const customer = 'client-replacement-private-0123456789'
const marker = 'user/PrivateStaff=A1'
const more = (action: string, accounts?: string[]) => ({
  format: 1,
  project: 'ONE',
  action,
  ...(accounts ? { accounts } : {}),
})
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-idp-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ directory: dir, project: 'ONE', name: 'Company', owner: 'Owner' })
  const settings = JSON.parse(readFileSync(paths.config, 'utf8'))
  settings.users.push({ id: 'review', key: 'REVIEW_KEY' })
  settings.projects[0].members.push({ id: 'review', roles: ['reviewer'], name: 'Review' })
  settings.projects.push({
    id: 'TWO',
    name: 'Second',
    members: [
      { id: 'owner', name: 'Other', roles: ['operator'] },
      { id: 'review', name: 'Backup', roles: ['admin'] },
    ],
    localInvitations: false,
  })
  const privateText = (path: string, value: string) =>
    writeFileSync(path, value + '\n', { mode: 0o600 })
  privateText(paths.config, JSON.stringify(settings))
  privateText(join(paths.secrets, 'REVIEW_KEY'), 'old-key-for-a-configured-reviewer-01234567890123')
  const files = {
    from: join(root, 'plan.json'),
    subjects: join(root, 'map'),
    clientSecret: join(root, 'client'),
  }
  privateText(files.from, JSON.stringify(first))
  privateText(files.subjects, 'owner=' + marker)
  privateText(files.clientSecret, customer)
  const save = (obj: object) => privateText(files.from, JSON.stringify(obj))
  const load = () => fromFile(paths.config, paths.secrets)
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          'scripts/identity.ts',
          '--dir',
          dir,
          '--from',
          files.from,
          ...args,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    )
  return { root, dir, paths, files, load, privateText, save, run }
}
test('identity plans carry no private material, new grants, or arbitrary callback targets', () => {
  assert.deepEqual(identityPlan.parse(first), first)
  for (const x of [
    { origin: 'wrong' },
    { origin: 'http://127.0.0.1' },
    { origin: 'https://example.org/path' },
    { issuer: 'https://example.org/.well-known/openid-configuration' },
    { issuer: 'https://user@example.org' },
    { issuer: 'https://example.org?code=1' },
    { issuer: 'javascript:bad' },
    { subject: 'new' },
    { secret: 'KEY' },
    { roles: ['admin'] },
    { accounts: [] },
    { accounts: ['owner', 'owner'] },
    { action: 'restore' },
    { method: 'none' },
  ])
    assert.equal(identityPlan.safeParse({ ...first, ...x }).success, false)
})
test('private host setup scopes cross-project identity, revokes the old login and preserves invitation behavior', async (t) => {
  const { dir, paths, files, load, run } = setup(t)
  const prev = load()
  const old = prev.secret(prev.users[0]!.key!)
  const options = ['--subjects', files.subjects, '--client-secret', files.clientSecret]
  const review = run('plan', ...options)
  assert.equal(review.callback, first.origin + '/api/oidc/callback')
  assert.deepEqual(
    review.projects.map((p: { localAdminRemains: boolean }) => p.localAdminRemains),
    [false, true],
  )
  assert.deepEqual(review.projects[1].affected, [{ id: 'owner', roles: ['operator'] }])
  assert.equal(load().oidc, undefined)
  assert.throws(() => applyIdentity(dir, files, 'wrong'), /Approval/)
  const lease = acquireLease(join(paths.data, 'service.lock.sqlite'))
  try {
    assert.throws(() => applyIdentity(dir, files, review.approval), /Stop/)
  } finally {
    lease.close()
  }
  const result = run('apply', ...options, '--confirm', review.approval)
  const audit = readFileSync(join(dir, 'identity-history', result.history + '.json'), 'utf8')
  for (const secret of [marker, customer, old])
    assert.ok(!JSON.stringify([review, result, audit]).includes(secret))
  const cfg = load()
  assert.equal(cfg.users[0]?.subject, marker)
  assert.equal(cfg.users[0]?.key, undefined)
  assert.equal(cfg.secret(cfg.oidc!.secret), customer)
  assert.deepEqual(
    cfg.projects.map((p) => p.localInvitations),
    [true, false],
  )
  assert.deepEqual(
    cfg.projects.map((p) => p.members),
    prev.projects.map((p) => p.members),
  )
  assert.throws(() => identityReview(dir, files), /issuer already/)
  const store = new Store(':memory:')
  const app = await createServer({ config: cfg, store, origin: first.origin })
  t.after(async () => {
    await app.close()
    store.close()
  })
  const get = await app.inject({
    url: '/api/projects/ONE/workspace',
    headers: { host: 'work.example.org', authorization: 'Bearer ' + old },
  })
  assert.equal(get.statusCode, 401)
})
test('approval binds private files, action and exact options and cannot reuse retired or conflicting identities', (t) => {
  const { dir, paths, files, privateText, save } = setup(t)
  const previous = identityReview(dir, files)
  const raw = readFileSync(paths.config, 'utf8')
  privateText(files.subjects, 'owner=different')
  assert.throws(() => applyIdentity(dir, files, previous.approval), /Approval/)
  privateText(files.subjects, 'owner=' + marker)
  privateText(files.clientSecret, 'another-value')
  assert.throws(() => applyIdentity(dir, files, previous.approval), /Approval/)
  privateText(
    files.clientSecret,
    readFileSync(join(paths.secrets, 'VIBEONE_OWNER_KEY'), 'utf8').trim(),
  )
  assert.throws(() => identityReview(dir, files), /fresh/)
  privateText(files.clientSecret, customer)
  for (const row of [
    '',
    'bad',
    'other=value',
    'owner=x\nowner=x',
    'owner=',
    'owner=x\nreview=y',
    'owner=' + 'x'.repeat(256),
  ]) {
    privateText(files.subjects, row)
    assert.throws(() => identityReview(dir, files))
  }
  privateText(files.subjects, 'owner=' + marker)
  if (process.platform !== 'win32') {
    chmodSync(files.subjects, 0o644)
    assert.throws(() => identityReview(dir, files), /private/)
    chmodSync(files.subjects, 0o600)
    const link = join(dir, 'linked')
    symlinkSync(files.subjects, link)
    assert.throws(() => identityReview(dir, { ...files, subjects: link }))
  }
  save({ ...first, accounts: ['tm-invited'] })
  assert.throws(() => identityReview(dir, files), /configured members/)
  assert.equal(readFileSync(paths.config, 'utf8'), raw)
  assert.equal(readdirSync(paths.secrets).length, 2)
})
test('additional bindings require a unique subject, rotate replaces only the client file and restoration issues fresh keys', (t) => {
  const { dir, files, load, save, privateText } = setup(t)
  const before = load()
  const old = before.secret(before.users[0]!.key!)
  const apply = (
    input: typeof files | { from: string; subjects?: string; clientSecret?: string },
  ) => applyIdentity(dir, input, identityReview(dir, input).approval)
  const { from, subjects, clientSecret } = files
  apply(files)
  const initial = load()
  save(more('bind', ['owner']))
  assert.throws(() => identityReview(dir, { from, subjects }), /already mapped/)
  save(more('bind', ['review']))
  privateText(subjects, 'review=' + marker)
  assert.throws(() => identityReview(dir, { from, subjects }), /Duplicate/)
  privateText(subjects, 'review=second')
  apply({ from, subjects })
  const accounts = load().users
  assert.equal(accounts[1]?.subject, 'second')
  save(more('rotate'))
  assert.throws(() => identityReview(dir, { from, clientSecret }), /fresh/)
  privateText(clientSecret, 'another-registered-client-secret')
  apply({ from, clientSecret })
  const rotated = load()
  assert.notEqual(rotated.oidc!.secret, initial.oidc!.secret)
  assert.deepEqual(rotated.users, accounts)
  save(more('restore', ['owner']))
  assert.throws(() => identityReview(dir, { from, subjects }))
  const recovered = apply({ from })
  assert.equal(recovered.generated.length, 1)
  const restored = load()
  assert.notEqual(restored.secret(restored.users[0]!.key!), old)
  assert.ok(restored.oidc)
  save(more('restore', ['review']))
  apply({ from })
  assert.equal(load().oidc, undefined)
  assert.deepEqual(
    load().projects.map((p) => p.localInvitations),
    [true, false],
  )
})
