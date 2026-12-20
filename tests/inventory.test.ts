import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeInventory, scopes, workspaceInventory } from '../scripts/inventory.ts'

const version = JSON.parse(readFileSync('package.json', 'utf8')).version as string
const path = (value: string) => ({ name: 'cdx:npm:package:path', value })
function fixture() {
  return {
    bomFormat: 'CycloneDX',
    metadata: { component: { 'bom-ref': 'vibeone@1', version: '1' } },
    components: [
      { 'bom-ref': '@vibeone/server@1', version: '1', properties: [path('apps/server')] },
      { 'bom-ref': 'q@1', version: '1', properties: [path('node_modules/q')] },
      { 'bom-ref': 'q@1', version: '1', properties: [path('apps/server/node_modules/q')] },
    ],
    dependencies: [
      { ref: 'vibeone@1', dependsOn: [] },
      { ref: '@vibeone/server@1', dependsOn: ['q@1'] },
      { ref: 'q@1', dependsOn: [] },
      { ref: 'q@1', dependsOn: [] },
    ],
  }
}
test('one package reference retains both paths and rejects conflicting data or missing edges', () => {
  const input = fixture()
  const result = normalizeInventory(input, 'server', '1')
  assert.equal(result.components.length, 2)
  assert.equal(result.dependencies.length, 3)
  assert.equal(result.components[1]?.properties?.length, 2)
  assert.equal(input.components[1]?.properties?.length, 1)
  assert.deepEqual(result.dependencies[0]?.dependsOn, ['@vibeone/server@1'])
  assert.throws(() => normalizeInventory(input, 'server', '2'), /version/)
  assert.throws(() => normalizeInventory(input, 'web', '1'), /workspace version/)
  for (const [mutate, pattern] of [
    [
      (f) => {
        f.components[2]!.version = '2'
      },
      /Conflicting package/,
    ],
    [
      (f) => {
        f.dependencies[3]!.dependsOn = ['q@1']
      },
      /Conflicting dependency/,
    ],
    [
      (f) => {
        f.dependencies[1]!.dependsOn = ['x@1']
      },
      /Missing dependency component/,
    ],
    [
      (f) => {
        f.dependencies[1]!.dependsOn = []
      },
      /Unreachable/,
    ],
    [
      (f) => {
        f.dependencies.splice(2)
      },
      /Missing dependency list/,
    ],
    [
      (f) => {
        f.dependencies[0]!.ref = 'z@1'
      },
      /Unexpected dependency owner/,
    ],
    [
      (f) => {
        f.components[2]!['bom-ref'] = '@openai/codex-linux-arm64@1'
        f.dependencies[3]!.ref = f.components[2]!['bom-ref']
        f.dependencies[1]!.dependsOn.push(f.dependencies[3]!.ref)
      },
      /Coding runtime outside/,
    ],
  ] as [(f: ReturnType<typeof fixture>) => void, RegExp][]) {
    const bad = fixture()
    mutate(bad)
    assert.throws(() => normalizeInventory(bad, 'server', '1'), pattern)
  }
})
test('all six lockfile inventories have unique identifiers and the correct runtime boundaries', () => {
  for (const scope of scopes) {
    const bom = workspaceInventory('.', scope, version)
    const refs = bom.components.map((c) => c['bom-ref'])
    assert.equal(new Set(refs).size, refs.length)
    assert.equal(bom.dependencies.length, refs.length + 1)
    assert.equal(
      refs.some((ref) => ref.startsWith('@openai/codex-sdk@')),
      scope === 'runner',
    )
    assert.equal(
      refs.some((ref) => ref.startsWith('@anthropic-ai/claude-agent-sdk@')),
      scope === 'runner',
    )
    assert.equal(
      refs.some((ref) => ref.startsWith('@playwright/test@')),
      false,
    )
    assert.equal(
      refs.some((ref) => ref.startsWith('fastify@')),
      scope === 'server',
    )
    assert.equal(
      refs.some((ref) => ref.startsWith('react@')),
      scope === 'web' || scope === 'prototype',
    )
  }
})
