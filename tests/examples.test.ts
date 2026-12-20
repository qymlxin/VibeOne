import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadConfig } from '../apps/server/config.ts'
import { receiverConfig } from '../apps/deployer/settings.ts'
import { runtimeKinds } from '../packages/contracts/runtime.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { boundRuntime, boundImage } from '../apps/server/config.ts'
import { inventory } from '../apps/server/instance.ts'
import { cloudEvent } from '../apps/server/channels.ts'
import { parseBuild } from '../apps/server/builds.ts'
import { alertPayload } from '../apps/server/incidents.ts'
import { receipt } from '../apps/server/releases.ts'
import { resourceTypes, permissions } from '../packages/contracts/model.ts'
import { testKey } from './fixtures.ts'
const example = (name: string) =>
  JSON.parse(readFileSync(new URL('../deploy/examples/' + name + '.json', import.meta.url), 'utf8'))
test('the example instance has isolated authority credentials and all sample inputs match its configuration', () => {
  const refs = new Set<string>()
  const config = loadConfig(example('project'), (name) => {
    refs.add(name)
    return name === 'SHOP_GITLAB'
      ? 'whsec_' + Buffer.alloc(32, 1).toString('base64')
      : testKey(name)
  })
  const summary = inventory(config)
  assert.equal(summary.oidc, true)
  assert.equal(summary.projects[0]?.gitLab, true)
  assert.equal(summary.projects[0]?.jira, true)
  const issue = example('jira').issue
  assert.equal(issue.fields.project.key, config.projects[0]?.jira?.projectKey)
  assert.equal(issue.fields.project.id, config.projects[0]?.jira?.projectId)
  assert.ok(issue.fields.labels.includes(config.projects[0]?.jira?.label))
  assert.ok(issue.self.startsWith(config.projects[0]?.jira?.site + '/rest/'))
  assert.ok(refs.size >= 18)
  assert.equal(JSON.stringify(config).includes('test-only'), false)
  const p = config.projects[0]!
  assert.deepEqual(
    p.members.flatMap((row) => row.roles),
    [...permissions],
  )
  assert.deepEqual([...new Set(p.resources.map((r) => r.type))].sort(), [...resourceTypes].sort())
  const ticket = cloudEvent(example('ticket'))
  assert.equal(ticket.source, 'cloudevents')
  const build = parseBuild(example('build'), { 'content-type': 'application/cloudevents+json' })
  assert.equal(build.context.source, p.quality!.source)
  assert.equal(build.customData.requirement, p.id + '-1')
  assert.deepEqual(
    build.customData.checks.map((c) => c.name),
    p.quality!.required,
  )
  const confirmation = receipt.parse(example('receipt'))
  assert.equal(confirmation.artifact, build.subject.content.artifactId)
  assert.equal(confirmation.requirement, build.customData.requirement)
  const alert = alertPayload.parse(example('alert')).alerts[0]!
  const target = p.environments.find((e) => e.id === alert.labels.vibeone_environment)!
  assert.equal(target.delivery, 'webhook')
  assert.equal(target.production, true)
  assert.ok(target.checks.includes(alert.labels.vibeone_resource!))
  for (const kind of runtimeKinds) {
    const { profile, spec } = resolveHost(example('runtime/' + kind))
    assert.equal(spec.runtime.kind, kind)
    assert.equal(spec.runtime.package, p.quality?.package)
    if (kind === 'docker') assert.deepEqual(spec.runtime, boundRuntime(p, spec.environment)?.target)
    if (profile.kind === 'compose' || profile.kind === 'nginx') {
      const filename = profile.kind === 'compose' ? 'compose.yaml' : 'nginx.conf'
      assert.equal(
        profile.checksum,
        hash(readFileSync(new URL('../deploy/examples/runtime/' + filename, import.meta.url))),
      )
    }
  }
  const receiver = receiverConfig.parse(example('deployer/config'))
  assert.equal(receiver.project, p.id)
  assert.equal(receiver.environment, target.id)
  assert.deepEqual(receiver.image, boundImage(p, target.id))
  assert.equal(alert.labels.vibeone_requirement, confirmation.requirement)
})
