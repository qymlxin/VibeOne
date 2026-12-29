import test from 'node:test'
import assert from 'node:assert/strict'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { loadConfig } from '../apps/server/config.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import { operation } from './connections-fixture.ts'
import { fixture, settings, testKey } from './fixtures.ts'

const enabled = {
  requireMerge: 'yes',
  forge: 'github',
  repositoryUrl: 'https://github.com/Example/shop',
  repositoryId: '42',
  branch: 'release/new',
}
test('merge verification is optional and has a dedicated read-only credential reference', (t) => {
  const { project } = fixture(t)
  const install = (patch: Record<string, string>) =>
    compileConnections(
      project,
      makePlan(connectionInventory(project), [operation('quality', patch)]),
    )
  assert.equal(install({}).updated.quality?.merge, undefined)
  for (const patch of [
    enabled,
    { ...enabled, forge: 'gitlab', repositoryUrl: 'https://git.example:9443/group/team/shop' },
  ]) {
    const { updated, review } = install(patch)
    assert.deepEqual(review.issues, [])
    const token = updated.quality!.merge!.token
    assert.match(token, /MERGE_READ/)
    assert.equal(review.credentials.find((x) => x.name === token)?.source, 'operator')
    assert.deepEqual(updated.quality?.merge, {
      provider: patch.forge,
      projectId: 42,
      projectUrl: patch.repositoryUrl,
      branch: patch.branch,
      token,
    })
    const config = { ...settings(), projects: [updated] }
    const [entry] = loadConfig(config, testKey).projects
    assert.equal(entry?.quality?.merge?.token, token)
    assert.throws(
      () =>
        loadConfig(config, (key) => (key === token ? testKey(updated.quality!.key) : testKey(key))),
      /dedicated/,
    )
    assert.throws(
      () => loadConfig(config, (key) => (key === token ? 'token with spaces' : testKey(key))),
      /Invalid read/,
    )
    assert.doesNotMatch(
      JSON.stringify(connectionInventory(updated)),
      /MERGE_READ|github.com|git.example/,
    )
  }
})
test('reject aliases, ambiguous paths and unrelated hosts before issuing the read credential', () => {
  for (const patch of [
    { forge: 'gitlab' },
    { repositoryUrl: 'https://git.example/shop/user' },
    { repositoryUrl: 'https://github.com/owner/team/shop' },
    { repositoryUrl: 'https://github.com/owner/x/../shop' },
    { repositoryUrl: 'https://github.com/foo/shop.git' },
    { repositoryUrl: 'https://github.com/owner/.git' },
    { repositoryUrl: 'https://github.com/owner/project?next' },
    { repositoryUrl: 'https://a:b@github.com/owner/project' },
    { branch: '../main' },
    { branch: 'abc.lock' },
    { branch: 'a//b' },
    { repositoryId: '0' },
  ])
    assert.throws(() => operation('quality', { ...enabled, ...patch }))
})
