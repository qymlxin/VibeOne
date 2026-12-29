import assert from 'node:assert/strict'
import test from 'node:test'
import { configuration } from '../apps/server/config.ts'
import { templateFor, type Inputs } from '../packages/contracts/catalog.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { fields, operation, simplePlan } from './connections-fixture.ts'

const schema = configuration.shape.projects.element.shape.jira
function installed(patch: Inputs) {
  return schema.safeParse({ ...fields.jira, ...patch, secret: 'JIRA_SIGNATURE' })
}

test('the Jira editor rejects host-incompatible values before adding a plan while preserving valid stored configurations', () => {
  const cases: [Inputs, RegExp][] = [
    [{ site: 'http://127.0.0.1:9090' }, /Jira Cloud 站点地址/],
    [{ projectId: '0' }, /正整数/],
    [{ projectKey: 'shop' }, /项目键须/],
    [{ label: 'bad label' }, /入站标签须/],
  ]
  const plan = simplePlan('jira')
  const row = plan.changes[0]!
  for (const [patch, message] of cases) {
    assert.equal(installed(patch).success, false)
    assert.throws(() => operation('jira', patch), message)
    assert.throws(
      () => normalizePlan({ ...plan, changes: [{ ...row, values: { ...row.values, ...patch } }] }),
      message,
    )
  }
  for (const patch of [
    { site: 'https://shop.atlassian.net/' },
    { site: 'https://shop.atlassian.net.example' },
    { site: 'https://shop.atlassian.net:443' },
    { site: 'https://shop.atlassian.net/rest/api/2' },
    { site: 'https://-shop.atlassian.net' },
    { projectKey: 'SHOP-X' },
    { projectId: '003' },
    { label: 'a'.repeat(101) },
  ] as Inputs[]) {
    assert.equal(installed(patch).success, false)
    assert.throws(() => operation('jira', patch))
  }
  const valid = {
    site: 'https://shop-2.atlassian.net',
    projectId: '10007',
    projectKey: 'SHOP_2',
    label: 'Orders_2.0-ready',
  }
  assert.equal(installed(valid).success, true)
  const local = operation('jira', valid)
  assert.deepEqual(local.values, { ...valid, feedback: 'no' })
  assert.deepEqual(normalizePlan(plan), plan)
  assert.ok(!JSON.stringify(plan).includes('JIRA_SIGNATURE'))
})
test('Jira guidance uses the existing host site policy and does not enable comment intake or outbound feedback', () => {
  const template = templateFor('jira')!
  const site = template.fields.find((f) => f.id === 'site')!
  assert.match(site.hint!, /atlassian\.net/)
  assert.doesNotMatch(site.hint!, /回环/)
  assert.match(template.credential!, /issue\.fields\.security/)
  assert.match(template.credential!, /jira:check/)
  assert.ok(!template.fields.some((f) => f.id === 'replies'))
  assert.equal(template.fields.find((f) => f.id === 'feedback')?.initial, 'no')
})
