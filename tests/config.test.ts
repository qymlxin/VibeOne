import test from 'node:test'
import assert from 'node:assert/strict'
import { getMember, authorize, getProject, loadConfig, sameToken } from '../apps/server/config.ts'
import { settings, testKey } from './fixtures.ts'
import { Problem } from '../apps/server/errors.ts'
test('identity, project and connector authority are separate', () => {
  const config = loadConfig(settings(), testKey)
  const p = getProject(config, 'ONE')
  assert.equal(JSON.stringify(config).includes(testKey('RUNNER_KEY')), false)
  assert.throws(() => authorize(getMember(p, 'viewer'), 'developer'), Problem)
  authorize(getMember(p, 'admin'), 'operator')
  assert.throws(() => getMember(p, 'someone'), Problem)
  assert.throws(() => getProject(config, 'TWO'), Problem)
  assert.equal(sameToken(undefined, ''), false)
  assert.throws(() => loadConfig(settings(), () => testKey('ONE')), /Duplicate/)
  assert.throws(() => loadConfig(settings(), () => 'short'), /Invalid secret/)
})
test('configuration fails closed on ambiguous or unsafe bindings', () => {
  for (const url of [
    'http://public.example',
    'file:///private',
    'https://name:pass@host',
    'https://host/path#fragment',
  ]) {
    const input = settings()
    input.projects[0]!.resources[0]!.url = url
    assert.throws(() => loadConfig(input, testKey), /Invalid config/)
  }
  const input = settings()
  const p = input.projects[0]!
  p.environments[0]!.production = true
  assert.throws(() => loadConfig(input, testKey), /Production/)
  p.resources[0]!.environment = 'prod'
  assert.throws(() => loadConfig(input, testKey), /cross-environment/)
  assert.throws(() => loadConfig({ ...settings(), key: 'secret' }, testKey), /Invalid config/)
})

test('personal accounts cannot impersonate internal audit actors', () => {
  for (const id of [
    'pipeline',
    'alertmanager',
    'system-ci',
    'system-runner',
    'recovery',
    'channel-github',
    'channel-gitlab',
    'channel-jira',
    'channel-feishu',
    'channel-dingtalk',
    'channel-cloudevents',
  ]) {
    const config = settings()
    Object.assign(config.users[0]!, { id })
    Object.assign(config.projects[0]!.members[0]!, { id })
    assert.throws(() => loadConfig(config, testKey), /users.0.id/)
  }
})
