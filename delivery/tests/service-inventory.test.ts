import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyImageInventory } from '../scripts/service-inventory.ts'
import { inventoryExample } from './image-sample.ts'
const digest = 'c'.repeat(64)

test('require consistent Syft metadata and bind the report to one saved service', () => {
  for (const arch of ['amd64', 'arm64']) {
    const { report, target } = inventoryExample('d'.repeat(40), digest, arch)
    verifyImageInventory(report, target, digest)
    for (const property of report.metadata.properties) {
      const duplicate = structuredClone(report)
      duplicate.metadata.properties.push(property)
      assert.throws(() => verifyImageInventory(duplicate, target, digest), /identity/)
      const mixed = structuredClone(report)
      mixed.metadata.properties.find((p) => p.name === property.name)!.value = 'different'
      assert.throws(() => verifyImageInventory(mixed, target, digest), /identity/)
    }
    const missing = structuredClone(report)
    missing.metadata.tools.components = []
    assert.throws(() => verifyImageInventory(missing, target, digest), /Invalid/)
    const wrong = structuredClone(report)
    wrong.metadata.component.name = 'different.tar'
    assert.throws(() => verifyImageInventory(wrong, target, digest), /Invalid/)
    assert.throws(() => verifyImageInventory(report, target, '0'.repeat(64)), /identity/)
  }
})
test('check installed package evidence for the architecture, application, OS and isolated SDKs', () => {
  const { report, target } = inventoryExample('d'.repeat(40), digest)
  for (const item of report.components) {
    const filtered = { ...report, components: report.components.filter((i) => i !== item) }
    assert.throws(() => verifyImageInventory(filtered, target, digest), /components/)
  }
  for (const name of [
    '@openai/codex-sdk',
    '@openai/codex',
    '@anthropic-ai/claude-agent-sdk-linux-arm64',
    '@anthropic-ai/claude-agent-sdk',
  ]) {
    const mixed = structuredClone(report)
    mixed.components.push({ type: 'library', name, purl: 'pkg:npm/' + name })
    assert.throws(() => verifyImageInventory(mixed, target, digest), /components/)
  }
  report.components.push({
    type: 'library',
    name: 'other',
    purl: 'pkg:deb/debian/other@1?arch=amd64',
  })
  assert.throws(() => verifyImageInventory(report, target, digest), /architecture/)
})

test('runtime-only images reject bundled JavaScript package managers without invalidating earlier inventories', () => {
  for (const version of ['0.2.0', '0.3.0', '0.3.1', '0.3.10', '0.4.0', '1.0.0']) {
    const { target, report } = inventoryExample('e'.repeat(40), digest, 'amd64', version)
    verifyImageInventory(report, target, digest)
    for (const manager of ['npm', 'npx', 'corepack', 'yarn', 'yarnpkg', 'pnpm']) {
      for (const location of [
        { type: 'library', name: manager, purl: 'pkg:npm/' + manager + '@1' },
        { type: 'application', name: manager },
        { type: 'library', name: 'alias', purl: 'pkg:npm/' + manager + '@1' },
      ]) {
        const check = () =>
          verifyImageInventory(
            { ...report, components: [...report.components, location] },
            target,
            digest,
          )
        if (['0.2.0', '0.3.0'].includes(version)) check()
        else assert.throws(check, /package manager/)
      }
    }
  }
})
