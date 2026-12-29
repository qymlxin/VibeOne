// Exercise the actual commit trailer, first-parent history and tag lookup in a disposable repo.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const check = fileURLToPath(new URL('desktop-version.mjs', import.meta.url))
function history(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'vo retry-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  const write = (name, data) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true })
    writeFileSync(join(cwd, name), data)
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Fixture')
  git('config', 'user.email', 'fixture@example.org')
  function commit(title, retry) {
    git('add', '.')
    git('commit', '-qm', title, ...(retry ? ['-m', 'Release-Retry: ' + retry] : []))
    return git('rev-parse', 'HEAD')
  }
  function bump(version) {
    const pkg = { name: '@vibeone/chat-desktop', version }
    write('clients/desktop/package.json', JSON.stringify(pkg))
    write('clients/desktop/package-lock.json', JSON.stringify({ ...pkg, packages: { '': pkg } }))
    return commit('chore(release): mark version ' + version)
  }
  function run(before, event = 'push', ref = 'refs/heads/main') {
    const r = spawnSync(process.execPath, [check], {
      cwd,
      encoding: 'utf8',
      env: { ...env, GITHUB_EVENT_NAME: event, GITHUB_REF: ref, VIBEONE_BEFORE: before },
    })
    if (r.status !== 0) throw Error(r.stderr)
    return r.stdout.includes('package after checks')
  }
  write('delivery/scripts/claim-storage.ts', '// existing command')
  write('delivery/tests/claim-storage.test.ts', '// existing test')
  bump('1.0.0')
  const milestone = bump('1.0.1')
  return { git, write, commit, run, milestone }
}

test('an explicit packaging repair reuses only an untagged version on main', (t) => {
  const { git, write, commit, run, milestone } = history(t)
  write('clients/desktop/distribution/image.mjs', '// packaging fix')
  const repair = commit('fix(release): repair the image', milestone)
  assert.equal(run(milestone), true)
  assert.equal(run(milestone, 'pull_request'), false)
  assert.equal(run(milestone, 'workflow_dispatch'), false)
  assert.equal(run(milestone, 'push', 'refs/heads/dev'), false)
  git('tag', 'v1.0.1')
  assert.throws(() => run(milestone), /already tagged/)
  write('MEMORY.md', 'docs')
  commit('docs(release): record the outcome')
  assert.equal(run(repair), false)
})

test('a retry cannot hide product changes or refer to an ordinary commit', (t) => {
  const { write, commit, run, milestone } = history(t)
  write('scripts/chat-archive.mjs', '// preparation')
  const ordinary = commit('chore(release): prepare packaging')
  assert.equal(run(milestone), false)
  write('scripts/chat-archive.mjs', '// rebuild')
  const marker = commit('fix(release): update packaging', ordinary)
  assert.throws(() => run(ordinary), /version increase/)
  write('clients/desktop/main.mjs', '// product code')
  commit('fix(desktop): change startup', milestone)
  assert.throws(() => run(marker), /product changes/)
})

test('a repair of the bundled recovery command requires its regression test', (t) => {
  const { write, commit, run, milestone } = history(t)
  write('clients/desktop/distribution/image.mjs', '// packaging fix')
  const image = commit('fix(release): repair image checks', milestone)
  write('delivery/scripts/claim-storage.ts', '// reserve before verification')
  const missingTest = commit('fix(delivery): reserve claims', milestone)
  assert.throws(() => run(image), /product changes/)
  write('delivery/tests/claim-storage.test.ts', '// duplicate Job')
  write('delivery/docs/guides/claim-recovery.md', 'operator guide')
  const paired = commit('test(delivery): check duplicate restore', milestone)
  assert.equal(run(missingTest), true)
  assert.equal(run(missingTest, 'pull_request'), false)
  write('delivery/apps/server/recovery.ts', '// change application code')
  commit('fix(delivery): change the service', milestone)
  assert.throws(() => run(paired), /product changes/)
})

test('a release retry cannot remove the command or modify other maintenance scripts', (t) => {
  const { git, write, commit, run, milestone } = history(t)
  write('scripts/chat-package.mjs', '// packaging fix')
  write('delivery/tests/claim-storage.test.ts', '// edit test')
  git('rm', '-q', 'delivery/scripts/claim-storage.ts')
  const removed = commit('chore(delivery): remove command', milestone)
  assert.throws(() => run(milestone), /product changes/)
  write('delivery/scripts/claim-storage.ts', '// command fix')
  write('delivery/scripts/projects.ts', '// different command')
  commit('fix(delivery): update other tools', milestone)
  assert.throws(() => run(removed), /product changes/)
})

test('only a full milestone on the main first-parent history can be retried', (t) => {
  const { git, write, commit, run, milestone } = history(t)
  git('switch', '-qc', 'side', milestone + '^1')
  write('scripts/chat-package.mjs', '// unrelated')
  const side = commit('chore(release): build elsewhere')
  git('switch', '-q', 'main')
  write('scripts/chat-package.mjs', '// updated')
  const repair = commit('fix(release): update the build', side)
  assert.throws(() => run(milestone), /first-parent/)
  write('scripts/chat-package.mjs', '// new attempt')
  commit('fix(release): reject short commits', milestone.slice(0, 7))
  assert.throws(() => run(repair), /full milestone/)
})

test('a retry must contain a real packaging change with the correct push baseline', (t) => {
  const { write, commit, run, milestone } = history(t)
  write('docs/notes.md', 'docs only')
  const notes = commit('docs(release): explain packaging', milestone)
  assert.throws(() => run(milestone), /packaging fix/)
  write('clients/desktop/distribution/image.mjs', '// actual packaging fix')
  commit('fix(release): update the archive', milestone)
  assert.throws(() => run(milestone), /first-parent/)
  assert.equal(run(notes), true)
})
