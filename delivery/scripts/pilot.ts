import { execFileSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkRecord } from './acceptance-check.ts'
import { bindInstaller } from './acceptance-binding.ts'
import { parseBuild } from '../packages/contracts/acceptance-record.ts'
import { hasSignatureOptions } from './release-signature.ts'
import { imageInventoryFile, scanImage } from './service-inventory.ts'
import { scopes, workspaceInventory } from './inventory.ts'
import {
  acceptanceFiles,
  checksumList,
  platformArch,
  productPaths,
  releaseFormat,
  scannedFormat,
  trackedFiles,
  verifyPackage,
} from './pilot-files.ts'

function text(command: string, args: string[], cwd = process.cwd()) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).trimEnd()
}
function run(cwd: string, command: string, ...args: string[]) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}
function json(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}
function imageFor(
  source: string,
  output: string,
  version: string,
  revision: string,
  platform?: string,
) {
  const arch = platformArch(platform)
  const tag = 'vibeone:' + version + '-' + revision.slice(0, 12) + (arch ? '-' + arch : '')
  if (text('docker', ['image', 'ls', '--quiet', tag]))
    throw Error('Image tag already exists: ' + tag)
  run(
    source,
    'docker',
    ...(platform ? ['buildx', 'build', '--load', '--platform', platform] : ['build']),
    '--target',
    'service',
    '--tag',
    tag,
    '--label',
    'org.opencontainers.image.revision=' + revision,
    '--label',
    'org.opencontainers.image.version=' + version,
    '.',
  )
  function inspect() {
    const [image] = JSON.parse(text('docker', ['image', 'inspect', tag]))
    if (
      image?.Config?.Labels?.['org.opencontainers.image.revision'] !== revision ||
      image.Config.Labels['org.opencontainers.image.version'] !== version ||
      image.Os !== 'linux' ||
      !['amd64', 'arm64'].includes(image.Architecture) ||
      (arch && image.Architecture !== arch) ||
      !/^sha256:[a-f0-9]{64}$/.test(image.Id)
    )
      throw Error('Unexpected service image')
    return image
  }
  const image = inspect()
  run(source, 'docker', 'image', 'save', '--output', join(output, 'service.tar'), tag)
  if (inspect().Id !== image.Id) throw Error('Local image changed while saving')
  return { tag, id: image.Id, os: image.Os, architecture: image.Architecture }
}

async function prepare(work: string, withImage: boolean, imageSbom: boolean, platform?: string) {
  const root = text('git', ['rev-parse', '--show-toplevel'])
  const here = process.cwd()
  // Use a commit with Git's cwd-relative pathspecs to retain the archive revision.
  if (
    here !== resolve(import.meta.dirname, '..') ||
    (here !== root && here !== join(root, 'delivery'))
  )
    throw Error('Run from the delivery module root')
  const revision = text('git', ['rev-parse', '--verify', 'HEAD^{commit}'])
  if (text('git', ['status', '--porcelain', '--untracked-files=no']))
    throw Error('Commit tracked changes before packaging')
  const count = trackedFiles(text('git', ['ls-tree', '-rz', revision, '--', ...productPaths]))
  const output = join(work, 'output')
  const source = join(work, 'VibeOne')
  mkdirSync(output)
  console.info('Preparing', count, 'product files from', revision)
  const archive = join(output, 'VibeOne.tar.gz')
  run(
    work,
    'git',
    '-C',
    process.cwd(),
    'archive',
    '--format=tar.gz',
    '--prefix=VibeOne/',
    '--output=' + archive,
    revision,
    '--',
    ...productPaths,
  )
  run(work, 'tar', '-xzf', archive)
  const { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
    throw Error('Expected a stable product version')
  const inventory = join(output, 'sbom')
  mkdirSync(inventory)
  for (const scope of scopes)
    json(join(inventory, scope + '.cdx.json'), workspaceInventory(source, scope, version))
  const install = ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline']
  run(source, 'npm', ...install, '--omit=dev', '--workspace=@vibeone/server')
  run(
    source,
    process.execPath,
    '--experimental-strip-types',
    'scripts/export-contracts.ts',
    '--dir',
    join(output, 'contracts'),
  )
  const study = join(source, 'prototype/delivery')
  run(study, 'npm', ...install, '--workspaces=false', '--include=optional')
  run(study, process.execPath, 'build.mjs')
  copyFileSync(join(study, 'preview.html'), join(output, 'preview.html'), constants.COPYFILE_EXCL)
  copyFileSync(join(source, 'compose.yaml'), join(output, 'compose.yaml'))
  const image = withImage ? imageFor(source, output, version, revision, platform) : undefined
  if (imageSbom) {
    if (!image) throw Error('Image inventory requires --with-image')
    json(join(output, imageInventoryFile), await scanImage(output, { revision, version, image }))
  }
  for (const name of [...acceptanceFiles, ...(image ? ['manage.sh'] : [])])
    copyFileSync(join(source, 'deploy/pilot', name), join(output, name), constants.COPYFILE_EXCL)
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const guide = readFileSync(join(source, 'deploy/pilot', file), 'utf8')
    const body = image
      ? guide.replaceAll('vibeone:replace-with-manifest-tag', image.tag)
      : guide.replace(/\n## (?:Optional offline service image|可选离线服务镜像)\n[\s\S]*$/, '\n')
    writeFileSync(join(output, file), body.trimEnd() + '\n', { flag: 'wx' })
  }
  const manifest = parseBuild({
    format: imageSbom ? scannedFormat : releaseFormat,
    version,
    revision,
    sourceFiles: count,
    ...(image ? { image } : {}),
  })
  json(join(output, 'manifest.json'), manifest)
  const html = bindInstaller(readFileSync(join(study, 'install.html'), 'utf8'), manifest)
  writeFileSync(join(output, 'install.html'), html, { flag: 'wx', mode: 0o600 })
  writeFileSync(join(output, 'SHA256SUMS'), await checksumList(output), { flag: 'wx' })
  return output
}

async function pack(target: string, withImage: boolean, imageSbom: boolean, platform?: string) {
  if (lstatSync(target, { throwIfNoEntry: false }))
    throw Error('Destination exists. Choose a new --dir.')
  const work = mkdtempSync(join(tmpdir(), 'vibeone-release-'))
  try {
    const output = await prepare(work, withImage, imageSbom, platform)
    // Reserve the new directory only after a successful build. Publish the checksum list last.
    mkdirSync(target, { mode: 0o700 })
    for (const name of ['contracts', 'sbom']) mkdirSync(join(target, name), { mode: 0o700 })
    const files = readdirSync(output, { recursive: true, encoding: 'utf8' }).filter(
      (name) => name !== 'SHA256SUMS',
    )
    for (const path of [...files, 'SHA256SUMS']) {
      if (lstatSync(join(output, path)).isFile())
        copyFileSync(join(output, path), join(target, path), constants.COPYFILE_EXCL)
    }
    return await verifyPackage(target, { platform, imageSbom })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

try {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      dir: { type: 'string' },
      'with-image': { type: 'boolean' },
      'image-sbom': { type: 'boolean' },
      platform: { type: 'string' },
      revision: { type: 'string' },
      sha256: { type: 'string' },
      signer: { type: 'string' },
      acceptance: { type: 'string' },
      environment: { type: 'string' },
      'require-complete': { type: 'boolean' },
      'record-sha256': { type: 'string' },
      'expected-exclusions': { type: 'string' },
      'record-signature': { type: 'string' },
      'record-signer': { type: 'string' },
      'record-allowed-signers': { type: 'string' },
      'record-revoked-keys': { type: 'string' },
      signature: { type: 'string' },
      'allowed-signers': { type: 'string' },
      'revoked-keys': { type: 'string' },
    },
  })
  const policy = {
    signature: values.signature,
    signer: values.signer,
    allowedSigners: values['allowed-signers'],
    revokedKeys: values['revoked-keys'],
  }
  const signed = hasSignatureOptions(policy)
  const recordDigest = values['record-sha256']
  const exclusions = values['expected-exclusions']
  const recordPolicy = {
    signature: values['record-signature'],
    signer: values['record-signer'],
    allowedSigners: values['record-allowed-signers'],
    revokedKeys: values['record-revoked-keys'],
  }
  const signedRecord = hasSignatureOptions(recordPolicy)
  if (
    signedRecord &&
    (!recordPolicy.signature ||
      !recordPolicy.signer ||
      !recordPolicy.allowedSigners ||
      recordPolicy.revokedKeys === '')
  )
    throw Error(
      'Use --record-signature, --record-signer and --record-allowed-signers together, with optional --record-revoked-keys',
    )
  const exactReview = recordDigest !== undefined || exclusions !== undefined || signedRecord
  if (exactReview && (!values['require-complete'] || !recordDigest || !exclusions))
    throw Error(
      'Use --require-complete, --record-sha256 DIGEST and --expected-exclusions none|CHECKS together for a final review',
    )
  const checksRecord =
    values.acceptance !== undefined ||
    values.environment !== undefined ||
    values['require-complete'] !== undefined
  if (
    checksRecord &&
    (positionals[0] !== 'verify' ||
      !values.acceptance ||
      !values.environment ||
      !values.revision ||
      !values.sha256)
  ) {
    throw Error(
      'Acceptance verification requires verify --dir DIRECTORY --revision FULL_COMMIT --sha256 DIGEST --acceptance EXTERNAL_JSON --environment CODE [--require-complete]',
    )
  }
  if (
    !values.dir ||
    positionals.length !== 1 ||
    !['pack', 'verify'].includes(positionals[0]!) ||
    (positionals[0] === 'verify' && values['with-image']) ||
    (positionals[0] === 'pack' &&
      (signed ||
        values.revision !== undefined ||
        values.sha256 !== undefined ||
        ((values.platform !== undefined || values['image-sbom']) && !values['with-image']))) ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(values).length
  )
    throw Error(
      'Expected pack --dir NEW_DIRECTORY [--with-image [--image-sbom] [--platform linux/amd64|linux/arm64]] or verify --dir DIRECTORY [--revision FULL_COMMIT] [--sha256 DIGEST] [--platform PLATFORM] [--image-sbom] [--signature FILE --signer ID --allowed-signers FILE [--revoked-keys FILE]] [--acceptance EXTERNAL_JSON --environment CODE [--require-complete]]',
    )
  const { revision, sha256, platform } = values
  const imageSbom = values['image-sbom'] ?? false
  platformArch(platform)
  const target = resolve(values.dir)
  const digest =
    positionals[0] === 'pack'
      ? await pack(target, values['with-image'] ?? false, imageSbom, platform)
      : await verifyPackage(target, { ...policy, revision, sha256, platform, imageSbom })
  console.info('Verified release directory', target)
  console.info(
    signed ? 'Verified OpenSSH signature for ' + policy.signer : 'No distributor signature checked',
  )
  console.info('SHA256SUMS SHA256', digest)
  if (checksRecord) {
    const review = exactReview
      ? {
          sha256: recordDigest!,
          exclusions: exclusions!,
          signature: signedRecord ? recordPolicy : undefined,
        }
      : undefined
    const counts = checkRecord(
      target,
      values.acceptance!,
      revision!,
      digest,
      values.environment!,
      review,
    )
    console.info(
      signedRecord
        ? 'Verified OpenSSH acceptance signature, record digest and exact exclusions'
        : review
          ? 'Verified acceptance digest and exact exclusions (no record signature checked)'
          : 'Unsigned acceptance record (review exclusions separately)',
      JSON.stringify(counts),
    )
    if (values['require-complete'] && counts.pending + counts.blocked > 0)
      throw Error('Acceptance contains pending or blocked checks')
  }
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Could not prepare or verify the release directory',
  )
  process.exitCode = 1
}
