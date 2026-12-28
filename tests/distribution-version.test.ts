import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { contracts } from '../scripts/contracts.ts'
import { scopes } from '../scripts/inventory.ts'

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const version: string = json('package.json').version
test('the product, six package manifests, lockfiles and exported API identify the same build', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const lock = json('package-lock.json')
  for (const path of [
    '',
    ...scopes.map((scope) =>
      scope === 'prototype'
        ? 'prototype/delivery'
        : scope === 'plugin-sdk'
          ? 'packages/plugin-sdk'
          : 'apps/' + scope,
    ),
  ]) {
    const study = path === 'prototype/delivery'
    const manifest = json(join(path, 'package.json'))
    const selected = study ? json(join(path, 'package-lock.json')) : lock
    assert.equal(manifest.version, version, path)
    assert.equal(selected.version, version, path)
    const row = selected.packages[study ? '' : path]
    assert.equal(row.name, manifest.name, path)
    assert.equal(row.version, version, path)
  }
  assert.equal(contracts(version)['openapi.json'].info.version, version)
})
test('both deployment charts identify the shipped application without a floating version', () => {
  for (const chart of ['vibeone', 'vibeone-recovery']) {
    const lines = readFileSync(join('deploy/helm', chart, 'Chart.yaml'), 'utf8').split(/\r?\n/)
    assert.deepEqual(
      lines.filter((l) => l.startsWith('appVersion:')),
      ['appVersion: "' + version + '"'],
    )
    assert.deepEqual(
      lines.filter((l) => l.startsWith('name:')),
      ['name: ' + chart],
    )
    assert.equal(lines.filter((l) => /^version: \d+\.\d+\.\d+$/.test(l)).length, 1)
  }
})
