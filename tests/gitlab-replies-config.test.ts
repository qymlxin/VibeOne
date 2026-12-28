import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { connectionInventory } from '../apps/server/connections.ts'
import { loadConfig } from '../apps/server/config.ts'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { identity } from '../apps/server/return-address.ts'
import { gitlabProjectUrl } from '../packages/contracts/gitlab-replies.ts'
import { makePlan, normalizePlan } from '../packages/contracts/connections.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { inventory, operation } from './connections-fixture.ts'
import { settings, testKey } from './fixtures.ts'

const scope = {
  receiveReplies: 'yes',
  replyReader: '612345',
  replyAuthors: '712341\n712342',
  replyAudience: 'yes',
}
const projectUrl = 'https://gitlab.example:8443/region/team/orders'

test('GitLab reply plans keep prior disabled values stable and reject hidden or unsafe account scopes', () => {
  assert.ok(gitlabProjectUrl.safeParse(projectUrl).success)
  for (const delimiter of ['?', '#'])
    assert.equal(gitlabProjectUrl.safeParse(projectUrl + delimiter).success, false)
  const disabled = operation('gitlab')
  assert.deepEqual(disabled.values, {
    projectId: '42',
    projectUrl: 'https://code.example/demo/orders',
    feedback: 'no',
  })
  const prior = makePlan(inventory, [disabled])
  assert.deepEqual(normalizePlan(prior).changes, [disabled])
  for (const key of [
    'replyReader',
    'replyAudience',
    'replyAuthors',
    'replyService',
    'token',
    'verifyUrl',
  ])
    assert.throws(() =>
      makePlan(inventory, [{ ...disabled, values: { ...disabled.values, [key]: '76' } }]),
    )
  const enabled = operation('gitlab', scope)
  assert.equal(enabled.values.replyService, undefined)
  assert.throws(() =>
    makePlan(inventory, [{ ...enabled, values: { ...enabled.values, replyService: '4231' } }]),
  )
  assert.equal(
    operation('gitlab', { ...scope, feedback: 'yes', replyService: '8123' }).values.replyService,
    '8123',
  )
  const invalid: Record<string, string>[] = [
    { replyAudience: 'no' },
    { replyAudience: '' },
    { replyAuthors: scope.replyReader },
    { replyReader: '0' },
    { replyReader: '-5' },
    { replyAuthors: '0123' },
    { replyAuthors: '8,8' },
    { replyAuthors: '1e6' },
    { replyAuthors: '1.5' },
    { replyAuthors: 'group' },
    { replyAuthors: '9007199254740992' },
    { replyAuthors: Array.from({ length: 101 }, (_, i) => String(i + 1)).join('\n') },
    { feedback: 'yes' },
    { feedback: 'yes', replyService: '712342' },
    { feedback: 'yes', replyService: scope.replyReader },
    { projectId: '2147483648' },
    { projectUrl: 'http://127.0.0.1/org/project' },
    { projectUrl: 'https://example.com/org/project?api=elsewhere' },
  ]
  for (const patch of invalid) assert.throws(() => operation('gitlab', { ...scope, ...patch }))
})

test('host approval names the sole read endpoint and checks a dedicated file before activation and rollback', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-intake-gitlab-plan-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = initialize({
    directory: join(root, 'company'),
    project: 'ONE',
    name: 'Sample',
    owner: 'Administrator',
  })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const source = connectionInventory(current())
  const request = { from: join(root, 'plan.json') }
  const write = (authors: string) =>
    writeFileSync(
      request.from,
      JSON.stringify(
        makePlan(source, [operation('gitlab', { ...scope, projectUrl, replyAuthors: authors })]),
      ),
    )
  write(scope.replyAuthors)
  const preview = planChanges(paths.dir, request)
  assert.deepEqual(
    preview.destinations.map((d) => d.destination),
    [projectUrl, 'https://gitlab.example:8443/api/graphql'],
  )
  const policy = JSON.stringify(preview.policies)
  assert.match(policy, /"replyAuthors":2/)
  assert.match(policy, /"audienceApproved":true/)
  assert.match(policy, /inboundReplyDigest/)
  assert.doesNotMatch(JSON.stringify(preview), /612345|712341|712342/)
  const key = preview.missing.find((name) => name.includes('_GITLAB_VERIFY_'))!
  assert.ok(key)
  assert.throws(() => activateChanges(paths.dir, request, preview.approval), /private files/)
  write('712343\n712344')
  assert.notEqual(planChanges(paths.dir, request).approval, preview.approval)
  assert.throws(() => activateChanges(paths.dir, request, preview.approval), /mismatch/)
  write(scope.replyAuthors)
  writeFileSync(join(paths.secrets, key), testKey(key), { mode: 0o600 })
  const result = activateChanges(paths.dir, request, preview.approval)
  const project = current()
  assert.equal(identity(project, 'gitlab'), undefined)
  assert.deepEqual(project.gitlab?.replies, {
    readerId: 612345,
    authors: [712341, 712342],
    audienceApproved: true,
    token: key,
  })
  assert.ok(result.generated.includes(project.gitlab!.secret))
  const rollback = { revision: result.history }
  activateChanges(paths.dir, rollback, planChanges(paths.dir, rollback).approval)
  assert.equal(current().gitlab, undefined)
})

test('direct configuration rejects reused GitLab readers, ambiguous roles and missing audience approval', () => {
  const signing = 'whsec_' + randomBytes(32).toString('base64')
  const binding = { projectId: 42, projectUrl, secret: 'LAB_SIGN' }
  const feedback = { token: 'LAB_WRITE' }
  const replies = {
    readerId: 22,
    serviceId: 32,
    authors: [1, 2],
    audienceApproved: true,
    token: 'LAB_READ',
  }
  function parse(policy?: unknown, reader = testKey('LAB_READ'), post = true, sign = signing) {
    const input = settings()
    Object.assign(input.projects[0]!, {
      gitlab: { ...binding, replies: policy, ...(post ? { feedback } : {}) },
    })
    return loadConfig(input, (key) =>
      key === 'LAB_SIGN' ? sign : key === 'LAB_READ' ? reader : testKey(key),
    )
  }
  for (const size of [31, 33]) {
    const value = 'whsec_' + Buffer.alloc(size, 5).toString('base64')
    assert.throws(() => parse(replies, undefined, true, value), /32-byte signing key/)
  }
  const before = identity(parse().projects[0]!, 'gitlab')
  const accepted = parse(replies)
  assert.ok(before)
  assert.equal(identity(accepted.projects[0]!, 'gitlab'), before)
  assert.doesNotMatch(JSON.stringify(accepted), /test-only-/)
  for (const patch of [
    { readerId: 1 },
    { readerId: 32 },
    { readerId: undefined },
    { serviceId: undefined },
    { serviceId: 2 },
    { authors: [] },
    { authors: [5, 5] },
    { authors: ['8'] },
    { audienceApproved: false },
    { audienceApproved: undefined },
    { token: undefined },
    { token: 'LAB_WRITE' },
    { token: 'LAB_SIGN' },
    { endpoint: 'https://elsewhere.example' },
  ])
    assert.throws(() => parse({ ...replies, ...patch }))
  assert.throws(() => parse(replies, undefined, false))
  for (const read of [
    signing,
    testKey('LAB_WRITE'),
    testKey('USER_ADMIN'),
    'tiny',
    'contains space',
    'a'.repeat(8193),
    'injected\r\n',
  ])
    assert.throws(() => parse(replies, read))
})

test('both GitLab guides load the same receive-only project fragment and only the declared reader', () => {
  let previous: unknown
  for (const suffix of ['', '.zh-CN']) {
    const guide = readFileSync(
      new URL('../docs/guides/gitlab-replies' + suffix + '.md', import.meta.url),
      'utf8',
    )
    const fragment = JSON.parse(guide.split('```json\n')[1]!.split('```')[0]!)
    if (previous) assert.deepEqual(fragment, previous)
    previous = fragment
    const input = settings()
    Object.assign(input.projects[0]!, fragment)
    const project = loadConfig(input, (key) =>
      key === 'SHOP_GITLAB_SIGN' ? 'whsec_' + Buffer.alloc(32, 4).toString('base64') : testKey(key),
    ).projects[0]!
    assert.equal(project.gitlab?.replies?.token, 'SHOP_GITLAB_READ')
    assert.equal(project.gitlab?.replies?.readerId, 61)
    assert.equal(project.gitlab?.feedback, undefined)
  }
})
