import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { operation } from './connections-fixture.ts'
import { settings, testKey } from './fixtures.ts'
import { identity } from '../apps/server/return-address.ts'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { loadConfig } from '../apps/server/config.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import { connectionInventory } from '../apps/server/connections.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'

const git = { receiveReplies: 'yes', repositoryId: '442', replyAuthors: '110011\n110012' }
test('a reviewed connection plan opts into two inbound scopes without granting posting', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-intake-replies-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = initialize({
    directory: join(root, 'instance'),
    project: 'ONE',
    name: 'Project',
    owner: 'Control',
  })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const inventory = connectionInventory(current())
  const request = { from: join(root, 'plan.json') }
  const plan = makePlan(inventory, [
    operation('github', git),
    operation('feishu', { receiveReplies: 'yes', replyConversations: 'chat1' }),
  ])
  writeFileSync(request.from, JSON.stringify(plan))
  const preview = planChanges(paths.dir, request)
  assert.doesNotMatch(JSON.stringify(preview.policies), /110011|110012|chat1/)
  assert.match(JSON.stringify(preview.policies), /replyAuthors/)
  assert.match(JSON.stringify(preview.policies), /inboundChats/)
  for (const key of preview.missing)
    writeFileSync(join(paths.secrets, key), testKey(key), { mode: 0o600 })
  activateChanges(paths.dir, request, preview.approval)
  const project = current()
  assert.deepEqual(project.github?.replies, { repositoryId: 442, authors: [110011, 110012] })
  assert.deepEqual(project.feishu?.replies, { conversations: ['chat1'] })
  assert.equal(project.github?.feedback, undefined)
  assert.equal(project.feishu?.feedback, undefined)
  assert.equal(identity(project, 'github'), undefined)
  assert.equal(identity(project, 'feishu'), undefined)
})

test('reply intake is off by default and refuses hidden fields, unsafe IDs and unsupported scopes', () => {
  assert.equal(operation('github').values.receiveReplies, 'no')
  assert.equal(operation('feishu').values.receiveReplies, 'no')
  for (const replyAuthors of ['0', '1.1', '1e3', '0011', '7,7', 'bot', '9007199254740992', '-1'])
    assert.throws(() => operation('github', { ...git, replyAuthors }))
  assert.throws(() => operation('github', { ...git, repositoryId: '0' }))
  assert.throws(() => operation('github', { ...git, feedback: 'yes' }), /服务账号/)
  assert.throws(() => operation('github', { ...git, feedback: 'yes', replyService: '110011' }))
  assert.equal(
    operation('github', { ...git, feedback: 'yes', replyService: '99' }).values.replyService,
    '99',
  )
  assert.throws(
    () => operation('feishu', { receiveReplies: 'yes', replyConversations: 'chat3' }),
    /白名单/,
  )
  for (const kind of ['github', 'gitlab', 'jira', 'dingtalk']) {
    const row = operation(kind)
    row.values.replyAuthors = '87'
    assert.throws(() => makePlan({ project: 'ONE', revision: 'new', installed: [] }, [row]))
  }
})

test('direct settings enforce the same reply scopes without invalidating unrelated outbound addresses', () => {
  const raw = settings()
  const github = { ...raw.projects[0]!.github, feedback: { token: 'GITHUB_POST' } }
  const feishu = {
    appId: 'cli-123',
    secret: 'FEISHU_APP',
    conversations: ['chat'],
    feedback: { conversations: ['chat'] },
  }
  const withScopes = (a?: unknown, b?: unknown) => {
    Object.assign(raw.projects[0]!, {
      github: { ...github, replies: a },
      feishu: { ...feishu, replies: b },
    })
    return loadConfig(raw, testKey).projects[0]!
  }
  const before = withScopes()
  const policy = { repositoryId: 442, authors: [7, 8], serviceId: 11 }
  assert.throws(() => withScopes({ ...policy, serviceId: undefined }))
  assert.throws(() => withScopes({ ...policy, authors: [11] }))
  assert.throws(() => withScopes({ ...policy, authors: [7, 7] }))
  assert.throws(() => withScopes(undefined, { conversations: ['elsewhere'] }))
  assert.throws(() => withScopes(undefined, { conversations: ['chat', 'chat'] }))
  const after = withScopes(policy, { conversations: ['chat'] })
  for (const provider of ['github', 'feishu'] as const) {
    assert.ok(identity(before, provider))
    assert.equal(identity(before, provider), identity(after, provider))
    after[provider]!.secret = 'DIFFERENT_KEY'
    assert.notEqual(identity(before, provider), identity(after, provider))
  }
})
