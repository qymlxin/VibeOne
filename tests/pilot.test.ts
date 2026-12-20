import { execFileSync, spawnSync } from 'node:child_process'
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
import { checkRecord } from '../scripts/acceptance-check.ts'
import { assertBinding, bindInstaller } from '../scripts/acceptance-binding.ts'
import { parseBuild, recordText } from '../packages/contracts/acceptance-record.ts'
import { checks, type RecordBook } from '../packages/contracts/handover.ts'
import { scopes } from '../scripts/inventory.ts'
import { inventoryExample } from './image-sample.ts'
import { reviewDeclarations, inventoryReview } from '../scripts/review-declarations.ts'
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
  assert.equal(
    trackedFiles(
      base +
        line('clients/desktop/package-lock.json') +
        line('crates/history-import/Cargo.toml') +
        line('crates/local-host/Cargo.toml') +
        line('services/chat/go.mod') +
        line('examples/chat-plugins/brief/app.mjs') +
        line('crates/client-core/Cargo.toml') +
        line('services/delivery/go.mod') +
        line('examples/cluster-plugins/app/plugin.json'),
    ),
    10,
  )
  for (const path of [
    'crates/client-core/target/debug/build',
    'services/delivery/secrets/runner',
    'examples/cluster-plugins/app/.env',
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

test('offline installer tags use only the bound build and cannot be injected twice', async (t) => {
  const { manifest } = await releaseSample(t, 'amd64')
  const html = '<html><head><title>x</title></head><body></body></html>'
  const bound = bindInstaller(html, manifest)
  assert.ok(bound.includes(encodeURIComponent(JSON.stringify(parseBuild(manifest)))))
  assert.throws(() => bindInstaller(bound, manifest), /mismatched/)
  assert.throws(() => bindInstaller('missing head', manifest), /mismatched/)
  assert.throws(() => bindInstaller(html, { ...manifest, version: '1.2.3"><script>' }))
  assert.throws(() => assertBinding(bound, { ...manifest, sourceFiles: 751 }), /mismatched/)
})
test('operator-pinned verification reports counts only and fails open items on request', async (t) => {
  const { root, manifest } = await releaseSample(t, 'amd64')
  const temp = mkdtempSync(join(tmpdir(), 'vo-accept-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const file = join(temp, 'internal.json')
  const installer = join(root, 'install.html')
  const html = bindInstaller('<html><head></head></html>', manifest)
  writeFileSync(installer, html)
  const list = await checksumList(root)
  writeFileSync(join(root, 'SHA256SUMS'), list)
  const fingerprint = createHash('sha256').update(list).digest('hex')
  const environment = 'SHOP-01'
  const book: RecordBook = {
    format: 'io.vibeone.acceptance.v1',
    environment,
    fingerprint,
    release: parseBuild(manifest),
    entries: [],
  }
  const run = (options: string[], action = 'verify') => {
    const out = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/pilot.ts', action, '--dir', root, ...options],
      { encoding: 'utf8' },
    )
    assert.doesNotMatch(
      out.stdout + out.stderr,
      /reviewer-88|evidence-14|secret-exclusion|SHOP-01|internal\.json/,
    )
    return out
  }
  const pins = ['--revision', revision, '--sha256', fingerprint, '--platform', 'linux/amd64']
  const args = ['--acceptance', file, '--environment', environment]
  const explicit = [...pins, ...args, '--require-complete']
  writeFileSync(file, recordText(book))
  assert.match(run([...pins, ...args]).stdout, /"pending":16/)
  assert.match(run(explicit).stderr, /pending or blocked/)
  assert.match(run(args).stderr, /requires verify/)
  assert.match(run(explicit, 'pack').stderr, /requires verify/)
  assert.match(run([...pins, '--environment', environment]).stderr, /requires verify/)
  assert.match(run([...explicit, '--environment', 'other']).stderr, /Expected pack/)
  assert.match(run([...pins, ...args.slice(0, -1), 'other']).stderr, /Cannot verify/)
  const core = { at: '2026-12-14T01:02:03.000Z', reviewer: 'reviewer-88', evidence: 'evidence-14' }
  book.entries = checks.map((check) => ({ check, result: 'passed', ...core }))
  book.entries.push({ check: 'coding', result: 'excluded', reason: 'secret-exclusion', ...core })
  writeFileSync(file, recordText(book))
  const success = run(explicit)
  assert.equal(success.status, 0)
  assert.match(success.stdout, /"passed":15,"blocked":0,"excluded":1/)
  book.entries.push({
    check: 'upgrade',
    result: 'blocked',
    owner: 'operations',
    due: '2027-01-12',
    reason: 'Waiting',
    ...core,
  })
  writeFileSync(file, recordText(book))
  assert.match(run(explicit).stderr, /pending or blocked/)
  const check = (path: string) => checkRecord(root, path, revision, fingerprint, environment)
  const alias = join(temp, 'linked')
  symlinkSync(file, alias)
  assert.throws(() => check(alias), /Cannot verify/)
  assert.throws(() => check(installer), /Cannot verify/)
  assert.throws(
    () => checkRecord(root, file, '1'.repeat(40), fingerprint, environment),
    /Cannot verify/,
  )
  assert.equal(check(file).blocked, 1)
  writeFileSync(
    file,
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(recordText(book))]),
  )
  assert.throws(() => check(file), /Cannot verify/)
  writeFileSync(file, recordText(book))
  writeFileSync(installer, html + ' changed')
  assert.throws(() => check(file), /Cannot verify/)
  assert.match(run(explicit).stderr, /checksum mismatch/)
})
test('legacy kits without a bound installer remain usable but cannot attest to acceptance', async (t) => {
  const { root, sha256 } = await releaseSample(t)
  assert.equal(await verifyPackage(root), sha256)
  const file = join(tmpdir(), 'vo-legacy-' + sha256 + '-' + process.pid)
  writeFileSync(file, '{}', { flag: 'wx' })
  t.after(() => rmSync(file))
  assert.throws(() => checkRecord(root, file, revision, sha256, 'LEGACY'), /Cannot verify/)
})

async function reviewFixture(t: TestContext) {
  const { root, manifest } = await releaseSample(t, 'arm64')
  const temp = mkdtempSync(join(tmpdir(), 'vo-record-review-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const file = join(temp, 'customer-reviewed.json')
  const environment = 'REVIEW-ONLY'
  writeFileSync(join(root, 'install.html'), bindInstaller('<head></head>', manifest))
  const list = await checksumList(root)
  writeFileSync(join(root, 'SHA256SUMS'), list)
  const fingerprint = createHash('sha256').update(list).digest('hex')
  const common = {
    at: '2026-12-19T00:00:00.000Z',
    reviewer: 'internal-reviewer',
    evidence: 'private-proof',
  }
  const book: RecordBook = {
    format: 'io.vibeone.acceptance.v1',
    release: parseBuild(manifest),
    environment,
    fingerprint,
    entries: checks.map((check) => ({ ...common, check, result: 'passed' })),
  }
  function save() {
    const bytes = recordText(book)
    writeFileSync(file, bytes)
    return createHash('sha256').update(bytes).digest('hex')
  }
  const digest = save()
  const args = [
    '--dir',
    root,
    '--revision',
    revision,
    '--sha256',
    fingerprint,
    '--platform',
    'linux/arm64',
    '--acceptance',
    file,
    '--environment',
    environment,
    '--require-complete',
  ]
  function run(flags: string[], expected: number, base = args) {
    const out = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/pilot.ts', 'verify', ...base, ...flags],
      { encoding: 'utf8', timeout: 10000 },
    )
    assert.doesNotMatch(
      out.stdout + out.stderr,
      /internal-reviewer|private-proof|internal-note|REVIEW-ONLY|customer-reviewed\.json|signatory@example/,
    )
    assert.equal(out.status, expected, out.stderr + out.stdout)
    return out
  }
  const final = (pin: string, exclusions: string) => [
    '--record-sha256',
    pin,
    '--expected-exclusions',
    exclusions,
  ]
  const review = (pin: string, exclusions: string) =>
    checkRecord(root, file, revision, fingerprint, environment, { sha256: pin, exclusions })
  return { root, temp, book, file, common, digest, save, args, run, final, review }
}

test('final acceptance binds exact bytes and the latest agreed exclusion set', async (t) => {
  const { book, common, digest, save, args, run, final, review } = await reviewFixture(t)
  const none = final(digest, 'none')
  assert.match(run(none, 0).stdout, /Verified acceptance digest and exact exclusions/)
  for (const flags of [none.slice(0, 2), none.slice(2), final('', 'none'), final(digest, '')])
    assert.match(run(flags, 1).stderr, /together/)
  assert.match(run(none, 1, args.slice(0, -1)).stderr, /together/)
  run([...none, ...none], 1)
  run(none, 1, args.slice(0, 8))
  for (const pin of ['0'.repeat(64), digest.toUpperCase(), digest + ' ', digest.slice(1)])
    assert.throws(() => review(pin, 'none'), /Cannot verify acceptance/)
  for (const list of ['', 'unknown', 'coding', 'none,none', 'none ', 'NONE'])
    assert.throws(() => review(digest, list), /Cannot verify acceptance/)
  book.entries[0]!.evidence = 'private-proof-changed'
  save()
  assert.match(run(none, 1).stderr, /Cannot verify acceptance/)
  for (const check of ['drafts', 'coding'] as const)
    book.entries.push({ ...common, check, result: 'excluded', reason: 'internal-note' })
  let pin = save()
  assert.equal(review(pin, 'coding,drafts').excluded, 2)
  assert.equal(review(pin, 'drafts,coding').passed, 14)
  for (const list of [
    'none',
    'coding',
    'drafts,drafts',
    'drafts,coding,',
    'drafts, coding',
    'drafts,intake',
    'coding,drafts,identity',
    'coding,unknown',
    'Coding,drafts',
  ])
    assert.throws(() => review(pin, list), /Cannot verify acceptance/)
  book.entries.push({ ...common, check: 'coding', result: 'passed' })
  pin = save()
  assert.equal(review(pin, 'drafts').excluded, 1)
  run(final(pin, 'drafts,coding'), 1)
  run(final(pin, 'drafts'), 0)
  book.entries.push({ ...common, check: 'origin', result: 'pending', reason: 'internal-note' })
  assert.throws(() => review(save(), 'drafts'), /Cannot verify acceptance/)
  book.entries.push({
    ...common,
    check: 'origin',
    result: 'blocked',
    reason: 'internal-note',
    owner: 'operations',
    due: '2027-04-07',
  })
  assert.throws(() => review(save(), 'drafts'), /Cannot verify acceptance/)
})

test(
  'approval uses a separate OpenSSH namespace, independent reviewer trust and the exact reviewed JSON',
  { skip: !existsSync('/usr/bin/ssh-keygen') && 'Optional OpenSSH tools unavailable' },
  async (t) => {
    const { root, temp, file, book, digest, save, run, final } = await reviewFixture(t)
    const ssh = (args: string[], input?: Buffer) =>
      execFileSync('/usr/bin/ssh-keygen', args, {
        env: { LANG: 'C' },
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
        timeout: 10000,
      })
    function testAuthority(id: string, message: string, scope: string) {
      const key = join(temp, 'key-' + scope)
      const signature = join(temp, scope + '.sig')
      const trust = join(temp, scope + '.allowed')
      const revoked = join(temp, scope + '.revoked')
      ssh(['-q', '-t', 'ed25519', '-C', 'test-only', '-N', '', '-f', key])
      const pub = readFileSync(key + '.pub', 'utf8')
      writeFileSync(trust, id + ' namespaces="' + scope + '" ' + pub)
      writeFileSync(revoked, pub)
      const sign = (namespace: string) =>
        writeFileSync(
          signature,
          ssh(['-Y', 'sign', '-n', namespace, '-f', key], readFileSync(message)),
        )
      sign(scope)
      return { id, signature, trust, revoked, sign, pub }
    }
    const approver = testAuthority('signatory@example.invalid', file, 'vibeone-acceptance')
    const issuer = testAuthority(
      'issuer@example.invalid',
      join(root, 'SHA256SUMS'),
      'vibeone-release',
    )
    const releaseArgs = [
      '--signature',
      issuer.signature,
      '--signer',
      issuer.id,
      '--allowed-signers',
      issuer.trust,
    ]
    const approval = [
      '--record-signature',
      approver.signature,
      '--record-signer',
      approver.id,
      '--record-allowed-signers',
      approver.trust,
    ]
    const pinned = final(digest, 'none')
    const signature = [...pinned, ...approval]
    const both = [...releaseArgs, ...signature]
    const one = run(signature, 0)
    assert.match(one.stdout, /No distributor signature checked/)
    assert.match(one.stdout, /Verified OpenSSH acceptance signature/)
    const ok = run(both, 0)
    assert.match(ok.stdout, /Verified OpenSSH signature for issuer/)
    assert.match(ok.stdout, /Verified OpenSSH acceptance signature/)
    assert.match(ok.stdout, /"passed":16/)
    assert.match(run([...releaseArgs, ...pinned], 0).stdout, /no record signature checked/)
    run([...both, '--record-revoked-keys', issuer.revoked], 0)
    run([...both, '--record-revoked-keys', approver.revoked], 1)
    run([...both, '--revoked-keys', issuer.revoked], 1)
    run([...both, '--record-signer', approver.id], 1)
    for (const partial of [
      approval.slice(0, 2),
      approval.slice(2),
      approval.slice(0, 4),
      ['--record-revoked-keys', approver.revoked],
      [...approval, '--record-revoked-keys', ''],
    ])
      assert.match(run([...pinned, ...partial], 1).stderr, /together/)
    assert.match(run(approval, 1).stderr, /together/)
    symlinkSync(approver.trust, join(temp, 'link'))
    for (const [index, bad] of [
      [1, issuer.signature],
      [1, join(root, 'README.md')],
      [3, '*'],
      [3, issuer.id],
      [3, 'wrong@example.invalid'],
      [5, issuer.trust],
      [5, join(temp, 'link')],
      [5, join(root, 'SHA256SUMS')],
    ] as const) {
      const flags = [...approval]
      flags[index] = bad
      assert.match(run([...pinned, ...flags], 1).stderr, /Cannot verify acceptance/)
    }
    // Even a broadly trusted reviewer key cannot validate a different purpose.
    writeFileSync(approver.trust, approver.id + ' ' + approver.pub)
    approver.sign('vibeone-release')
    run(both, 1)
    approver.sign('vibeone-acceptance')
    run(both, 0)
    book.entries[1]!.evidence = 'private-proof-revised'
    const revised = save()
    const current = [...final(revised, 'none'), ...approval]
    run(current, 1)
    approver.sign('vibeone-acceptance')
    run(current, 0)
    run(signature, 1)
  },
)

test('inventory declaration review reports field categories without copying vendor content', () => {
  const base = {
    name: '@org/util',
    type: 'library',
    version: '1.2.3',
    properties: [{ name: 'path', value: 'private/secret' }],
  }
  const item = { license: { id: 'MIT' } }
  const doc = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    components: [
      { name: '/private/secret', type: 'file' },
      { ...base, licenses: [] },
      { ...base, licenses: [item] },
      { ...base, licenses: [{ expression: 'MIT OR Apache-2.0' }] },
      {
        ...base,
        licenses: [
          item,
          { license: { name: 'supplier-specific', text: { content: 'private notice' } } },
        ],
      },
      { ...base, name: 'unreported' },
    ],
  }
  const result = reviewDeclarations(doc)
  assert.deepEqual(result.counts, { files: 1, missing: 2, identifiers: 1, expression: 1, named: 1 })
  assert.deepEqual(
    result.review.map((r) => r.index),
    [1, 3, 4, 5],
  )
  assert.doesNotMatch(JSON.stringify(result), /private|notice|secret|supplier-specific|Apache/)
  assert.equal(result.entries, 6)
})

test('unsupported component layouts and ambiguous license shapes cannot lose records', () => {
  const base = { name: 'a', version: '1.2.3', type: 'library' }
  const read = (entry: unknown) =>
    reviewDeclarations({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [base, entry] })
  for (const invalid of [
    undefined,
    [],
    null,
    {},
    { ...base, components: [base] },
    { ...base, name: 'private/secret' },
    { ...base, type: 'file', components: [] },
    { ...base, version: 'check\nname' },
    ...[
      null,
      false,
      'MIT',
      [{}],
      [{ license: {} }],
      [{ expression: ' ' }],
      [{ license: { id: 'MIT', name: 'custom' } }],
      [{ license: { id: 'x' }, expression: 'MIT' }],
      [{ expression: 'MIT' }, { expression: 'Apache-2.0' }],
    ].map((licenses) => ({ ...base, licenses })),
  ])
    assert.throws(() => read(invalid), /Unsupported/)
  assert.throws(() =>
    reviewDeclarations({ bomFormat: 'CycloneDX', specVersion: 'private', components: [base] }),
  )
  assert.throws(() =>
    reviewDeclarations({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [] }),
  )
})

test('all seven declarations are bound to the verified release, platform and original file digests', async (t) => {
  const { root, file, manifest } = await releaseSample(t, 'amd64')
  const { report } = inventoryExample(
    revision,
    await fileDigest(join(root, 'service.tar')),
    'amd64',
  )
  const components = report.components.map((c) => ({ ...c, version: c.version ?? '1.0' }))
  writeFileSync(join(root, imageInventoryFile), JSON.stringify({ ...report, components }))
  for (const scope of scopes)
    writeFileSync(
      join(root, 'sbom', scope + '.cdx.json'),
      JSON.stringify({
        bomFormat: 'CycloneDX',
        specVersion: '1.5',
        components: [
          {
            type: 'library',
            name: '@org/' + scope,
            version: '0.2.0',
            licenses: [{ license: { id: 'MIT' } }],
          },
        ],
      }),
    )
  writeFileSync(file, JSON.stringify({ ...manifest, format: scannedFormat }))
  writeFileSync(join(root, 'SHA256SUMS'), await checksumList(root))
  const hash = await fileDigest(join(root, 'SHA256SUMS'))
  const args = [
    '--dir',
    root,
    '--revision',
    revision,
    '--platform',
    'linux/amd64',
    '--sha256',
    hash,
  ]
  const good = await inventoryReview(args)
  assert.equal(good.signature, 'not-checked')
  assert.equal(good.rights, 'not-assessed')
  assert.deepEqual(
    good.inventories.map((inv) => inv.scope),
    [...scopes, 'service'],
  )
  for (const inv of good.inventories)
    assert.equal(inv.sha256, await fileDigest(join(root, inv.file)))
  for (const bad of [
    args.slice(0, -2),
    [...args, '--dir', root],
    args.map((v) => (v === revision ? '1'.repeat(40) : v)),
    args.map((v) => (v === hash ? 'f'.repeat(64) : v)),
    args.map((v) => (v === 'linux/amd64' ? 'linux/arm64' : v)),
  ])
    await assert.rejects(inventoryReview(bad))
  writeFileSync(join(root, 'sbom', 'runner.cdx.json'), '{}')
  await assert.rejects(inventoryReview(args), /checksum mismatch/)
})
