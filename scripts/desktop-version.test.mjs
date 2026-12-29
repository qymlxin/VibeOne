import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { desktopVersion, shouldPackage } from './desktop-version.mjs'

const base = {
  event: 'push',
  ref: 'refs/heads/main',
  current: '0.10.0',
  before: '1'.repeat(40),
  baseline: () => '0.9.10',
}

test('only a stable increase on main permits CI distribution artifacts', () => {
  assert.equal(shouldPackage(base), true)
  for (const current of ['0.9.11', '1.0.0']) assert.equal(shouldPackage({ ...base, current }), true)
  assert.equal(shouldPackage({ ...base, current: '0.9.10' }), false)
  for (const change of [
    { event: 'pull_request' },
    { event: 'workflow_dispatch' },
    { ref: 'refs/tags/v0.10.0' },
    { ref: 'refs/heads/dev' },
  ])
    assert.equal(shouldPackage({ ...base, ...change }), false)
})

test('missing history and downgrades fail closed, including on review', () => {
  for (const event of ['push', 'pull_request']) {
    for (const before of [undefined, '', '0'.repeat(40), 'main', '123456'])
      assert.throws(() => shouldPackage({ ...base, before, event }), /baseline/)
    assert.throws(() => shouldPackage({ ...base, current: '0.9.9', event }), /downgrade/)
    assert.throws(
      () =>
        shouldPackage({
          ...base,
          event,
          baseline: () => {
            throw Error('missing')
          },
        }),
      /missing/,
    )
  }
})

test('the desktop package and both lockfile entries must agree', () => {
  const manifest = { name: '@vibeone/chat-desktop', version: '1.0.0' }
  const lock = { ...manifest, packages: { '': manifest } }
  assert.equal(desktopVersion(manifest, lock), manifest.version)
  for (const version of ['v1.0.0', '0.01.1', '2.0.0-rc.0', '1', '', 123]) {
    const invalid = { ...manifest, version }
    assert.throws(() => desktopVersion(invalid, { ...invalid, packages: { '': invalid } }))
  }
  for (const invalid of [
    { ...lock, version: '0.9.9' },
    { ...lock, packages: {} },
    { ...lock, packages: { '': { ...manifest, version: '0.9.9' } } },
    { ...lock, name: 'vibeone' },
  ])
    assert.throws(() => desktopVersion(manifest, invalid))
})

test('all distribution jobs wait for the same checks and the milestone flag', () => {
  const workflow = readFileSync(new URL('../.github/workflows/chat.yml', import.meta.url), 'utf8')
  const jobs = workflow.split('\njobs:\n')[1].split(/(?=^  [\w-]+:$)/m)
  const uploads = jobs.filter((job) => job.includes('actions/upload-artifact@'))
  assert.deepEqual(uploads.map((job) => job.split(':')[0].trim()).sort(), [
    'delivery-archive',
    'linux-archives',
    'mac-archives',
  ])
  for (const job of uploads) {
    assert.match(job, /^    needs: \[hosts, compose, desktop, delivery\]$/m)
    assert.match(job, /^    if: needs\.hosts\.outputs\.package == 'true'$/m)
    assert.match(job, /if-no-files-found: error/)
  }
})
