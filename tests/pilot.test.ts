import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checksumList, trackedFiles, verifyPackage } from '../scripts/pilot-files.ts'
import { scopes } from '../scripts/inventory.ts'

const revision = 'a'.repeat(40)
test('only regular product files in the selected revision are eligible for archiving', () => {
  const line = (path: string, mode = '100644') => mode + ' blob ' + revision + '\t' + path + '\0'
  const base = line('package.json') + line('package-lock.json')
  assert.equal(
    trackedFiles(
      base + line('scripts/test.sh', '100755') + line('deploy/examples/company.setup.json'),
    ),
    4,
  )
  for (const path of [
    '.data/tenant.sqlite',
    '.agents/tools.sh',
    '.scratch/TODO.md',
    'apps/../secret',
    'apps/node_modules/a',
    'apps/server/.env.prod',
    'deploy/tenant.setup.json',
    'deploy/secrets/USER',
    'apps/web/dist/file',
    'apps/logs/app.log',
    'apps/private.PEM',
    '/etc/hosts',
    'apps/.git/config',
    'apps/dir\nescape',
  ]) {
    assert.throws(() => trackedFiles(base + line(path)))
  }
  assert.throws(() => trackedFiles(base + line('apps/link', '120000')))
  assert.throws(() => trackedFiles(base + line('apps/A') + line('apps/a')))
  assert.throws(() => trackedFiles(''))
})

async function sample(t: TestContext, image = false) {
  const root = mkdtempSync(join(tmpdir(), 'vo-pilot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'contracts'))
  mkdirSync(join(root, 'sbom'))
  for (const path of [
    'README.md',
    'README.zh-CN.md',
    'preview.html',
    'compose.yaml',
    'VibeOne.tar.gz',
    ...['openapi', 'command.schema', 'project.schema', 'setup.schema'].map(
      (x) => 'contracts/' + x + '.json',
    ),
    ...scopes.map((s) => 'sbom/' + s + '.cdx.json'),
  ])
    writeFileSync(join(root, path), path)
  const meta = image
    ? {
        os: 'linux',
        architecture: 'arm64',
        id: 'sha256:' + 'a'.repeat(64),
        tag: 'vibeone:0.2.0-' + revision.slice(0, 12),
      }
    : undefined
  if (image) writeFileSync(join(root, 'service.tar'), 'image')
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({ format: 'io.vibeone.pilot.v1', version: '0.2.0', revision, image: meta }),
  )
  writeFileSync(join(root, 'SHA256SUMS'), await checksumList(root))
  await verifyPackage(root)
  return root
}

test('a checksum list covers the exact set of files and never follows outgoing symlinks', async (t) => {
  const root = await sample(t)
  const page = join(root, 'preview.html')
  copyFileSync(page, join(root, 'copy.html'))
  await assert.rejects(verifyPackage(root), /unexpected/)
  rmSync(join(root, 'copy.html'))
  writeFileSync(page, 'changed')
  await assert.rejects(verifyPackage(root), /checksum mismatch/)
  rmSync(page)
  symlinkSync('README.md', page)
  await assert.rejects(verifyPackage(root), /regular file/)
  rmSync(page)
  await assert.rejects(verifyPackage(root), /Incomplete/)
})

test('image payloads are mandatory only when declared and checksums cannot list arbitrary paths', async (t) => {
  const root = await sample(t, true)
  writeFileSync(join(root, 'SHA256SUMS'), revision + '  ../file\n')
  await assert.rejects(verifyPackage(root), /checksum mismatch/)
  rmSync(join(root, 'service.tar'))
  await assert.rejects(verifyPackage(root), /Incomplete/)
})
