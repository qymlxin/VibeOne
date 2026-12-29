import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checked, selected, localApps } from '../tools/catalog.mjs'

test('only reviewed panel declarations and permissions may ship', () => {
  assert.deepEqual(selected().slice(0, 4), ['files', 'editor', 'changes', 'terminal'])
  assert.deepEqual(selected('changes,files'), ['changes', 'files'])
  for (const value of ['files,files', 'files,agent-codex', '__proto__', ''])
    assert.throws(() => selected(value))
  for (const name of selected()) {
    const path = new URL(
      (localApps.has(name) ? '../tools/' : '../node_modules/vibeone-plugins/') +
        name +
        '/plugin.json',
      import.meta.url,
    )
    const manifest = JSON.parse(readFileSync(path))
    assert.equal(checked(name, manifest).name, name)
    assert.throws(() =>
      checked(name, { ...manifest, permissions: [...manifest.permissions, 'other'] }),
    )
    assert.throws(() => checked(name, { ...manifest, panels: [] }))
  }
})
