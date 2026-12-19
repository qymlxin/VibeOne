import { execFileSync } from 'node:child_process'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  linkSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  acceptanceFiles,
  checksumList,
  releaseFormat,
  scannedFormat,
  trackedFiles,
  verifyPackage,
} from '../scripts/pilot-files.ts'
import { scopes } from '../scripts/inventory.ts'
import { inventoryExample } from './image-sample.ts'
import { imageInventoryFile, fileDigest } from '../scripts/service-inventory.ts'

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

async function releaseSample(t: TestContext, arch?: string) {
  const root = await sample(t, !!arch)
  const file = join(root, 'manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.format = releaseFormat
  writeFileSync(join(root, 'install.html'), 'Offline installer')
  manifest.sourceFiles = 750
  if (arch) {
    manifest.image.architecture = arch
    manifest.image.tag += '-' + arch
    writeFileSync(join(root, 'manage.sh'), '#!/bin/sh')
  }
  for (const f of acceptanceFiles) writeFileSync(join(root, f), 'Pending')
  writeFileSync(file, JSON.stringify(manifest))
  const checksums = await checksumList(root)
  writeFileSync(join(root, 'SHA256SUMS'), checksums)
  return { root, file, manifest, sha256: createHash('sha256').update(checksums).digest('hex') }
}

test('a full revision, an independent checksum digest and target architecture pin each delivery', async (t) => {
  for (const arch of ['arm64', 'amd64']) {
    const { root, sha256, file, manifest } = await releaseSample(t, arch)
    const platform = 'linux/' + arch
    assert.equal(await verifyPackage(root, { revision, sha256, platform }), sha256)
    await assert.rejects(
      verifyPackage(root, { revision: revision.slice(0, 12) }),
      /revision mismatch/,
    )
    await assert.rejects(
      verifyPackage(root, { platform: arch === 'arm64' ? 'linux/amd64' : 'linux/arm64' }),
      /platform mismatch/,
    )
    await assert.rejects(verifyPackage(root, { platform: 'windows/amd64' }), /Expected --platform/)
    writeFileSync(join(root, 'README.md'), 'changed instructions')
    writeFileSync(join(root, 'SHA256SUMS'), await checksumList(root))
    await assert.rejects(verifyPackage(root, { sha256 }), /Independent/)
    manifest.image.tag += '-wrong'
    writeFileSync(file, JSON.stringify(manifest))
    await assert.rejects(verifyPackage(root), /image identity/)
    writeFileSync(file, 'x'.repeat(8193))
    await assert.rejects(verifyPackage(root), /oversized/)
  }
})
test('image-less releases carry both acceptance forms and reject image pins and helpers', async (t) => {
  const { root, sha256 } = await releaseSample(t)
  assert.equal(await verifyPackage(root, { revision, sha256 }), sha256)
  await assert.rejects(verifyPackage(root, { platform: 'linux/amd64' }), /platform mismatch/)
  writeFileSync(join(root, 'manage.sh'), 'unexpected')
  await assert.rejects(verifyPackage(root), /unexpected/)
  rmSync(join(root, 'manage.sh'))
  rmSync(join(root, 'ACCEPTANCE.md'))
  await assert.rejects(verifyPackage(root), /Incomplete/)
})
test('a release requires its own exact installer inventory and older deliveries remain verifiable', async (t) => {
  const { root, manifest, file } = await releaseSample(t)
  const install = join(root, 'install.html')
  rmSync(install)
  await assert.rejects(verifyPackage(root), /Incomplete/)
  manifest.format = 'io.vibeone.release.v1'
  writeFileSync(file, JSON.stringify(manifest))
  writeFileSync(join(root, 'SHA256SUMS'), await checksumList(root))
  await verifyPackage(root)
  writeFileSync(install, 'unexpected')
  await assert.rejects(verifyPackage(root), /unexpected/)
})
test('a release cannot omit offline tooling, alias files with hard links or grow the checksum file', async (t) => {
  const { root } = await releaseSample(t, 'amd64')
  const script = join(root, 'manage.sh')
  rmSync(script)
  await assert.rejects(verifyPackage(root), /Incomplete/)
  linkSync(join(root, 'README.md'), script)
  await assert.rejects(verifyPackage(root), /regular file/)
  writeFileSync(join(root, 'SHA256SUMS'), ' '.repeat(8193))
  await assert.rejects(verifyPackage(root), /oversized/)
})

test('a customer can require an image inventory without widening the prior release format', async (t) => {
  for (const arch of ['amd64', 'arm64']) {
    const { root, file, manifest } = await releaseSample(t, arch)
    await assert.rejects(verifyPackage(root, { imageSbom: true }), /inventory/)
    const archive = join(root, 'service.tar')
    const reportFile = join(root, imageInventoryFile)
    const { report } = inventoryExample(revision, await fileDigest(archive), arch)
    writeFileSync(reportFile, JSON.stringify(report))
    await assert.rejects(verifyPackage(root), /unexpected/)
    manifest.format = scannedFormat
    writeFileSync(file, JSON.stringify(manifest))
    const checks = await checksumList(root)
    assert.ok(checks.includes(imageInventoryFile))
    writeFileSync(join(root, 'SHA256SUMS'), checks)
    await verifyPackage(root, { imageSbom: true, platform: 'linux/' + arch })
    await verifyPackage(root)
    writeFileSync(archive, 'new service archive')
    await assert.rejects(checksumList(root), /identity/)
    writeFileSync(archive, 'image')
    writeFileSync(reportFile, JSON.stringify({ ...report, bomFormat: 'other' }))
    await assert.rejects(checksumList(root), /Invalid service image/)
    rmSync(reportFile)
    await assert.rejects(verifyPackage(root), /Incomplete/)
    symlinkSync('../README.md', reportFile)
    await assert.rejects(verifyPackage(root), /regular file/)
  }
})
test('an image-less package can never claim an image inventory', async (t) => {
  const { root, file, manifest } = await releaseSample(t)
  manifest.format = scannedFormat
  writeFileSync(file, JSON.stringify(manifest))
  await assert.rejects(checksumList(root), /inventory/)
})

test(
  'a supplied signer uses detached OpenSSH trust outside the release and covers the same checksum bytes',
  {
    skip: !existsSync('/usr/bin/ssh-keygen') && 'Optional OpenSSH tools unavailable',
  },
  async (t) => {
    const { root, sha256 } = await releaseSample(t, 'arm64')
    const keys = mkdtempSync(join(tmpdir(), 'vo-test-signing-'))
    t.after(() => rmSync(keys, { recursive: true, force: true }))
    const signer = 'rehearsal@example.invalid'
    const key = join(keys, 'test-key')
    const signature = join(keys, 'checksums.sig')
    const allowedSigners = join(keys, 'allowed_signers')
    const revokedKeys = join(keys, 'revoked')
    const sums = join(root, 'SHA256SUMS')
    const ssh = (args: string[], input?: Buffer) =>
      execFileSync('/usr/bin/ssh-keygen', args, {
        env: { LANG: 'C' },
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
        timeout: 10000,
      })
    ssh(['-q', '-t', 'ed25519', '-C', 'test-only', '-N', '', '-f', key])
    const pub = readFileSync(key + '.pub', 'utf8')
    writeFileSync(allowedSigners, signer + ' namespaces="vibeone-release" ' + pub)
    writeFileSync(revokedKeys, pub)
    const sign = (namespace: string) =>
      writeFileSync(signature, ssh(['-Y', 'sign', '-n', namespace, '-f', key], readFileSync(sums)))
    const policy = { signer, signature, allowedSigners }
    sign('vibeone-release')
    assert.equal(await verifyPackage(root, { ...policy, sha256, revision }), sha256)
    await assert.rejects(verifyPackage(root, { ...policy, revokedKeys }), /signer policy rejected/)
    await assert.rejects(
      verifyPackage(root, { ...policy, signer: 'other' }),
      /signer policy rejected/,
    )
    for (const bad of [
      { signature },
      { allowedSigners },
      { revokedKeys },
      { ...policy, signer: '*' },
      { ...policy, signer: 'bad\nname' },
      { ...policy, signer: 'two,ids' },
    ])
      await assert.rejects(verifyPackage(root, bad), /together/)
    await assert.rejects(
      verifyPackage(root, { ...policy, allowedSigners: join(root, 'README.md') }),
      /outside/,
    )
    symlinkSync(allowedSigners, join(keys, 'link'))
    await assert.rejects(
      verifyPackage(root, { ...policy, allowedSigners: join(keys, 'link') }),
      /external/,
    )
    sign('file')
    await assert.rejects(verifyPackage(root, policy), /signer policy rejected/)
    sign('vibeone-release')
    writeFileSync(join(root, 'README.md'), 'changed')
    await assert.rejects(verifyPackage(root, policy), /checksum mismatch/)
    writeFileSync(sums, await checksumList(root))
    await assert.rejects(verifyPackage(root, policy), /signer policy rejected/)
    await verifyPackage(root)
  },
)
