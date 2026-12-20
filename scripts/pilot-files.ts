import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { scopes } from './inventory.ts'
import { verifySigner, type SignerOptions } from './release-signature.ts'
import {
  fileDigest,
  imageInventoryFile,
  inventoryLimit,
  verifyImageInventory,
} from './service-inventory.ts'

export const productPaths = [
  '.dockerignore',
  '.gitattributes',
  '.gitignore',
  '.prettierrc.json',
  '.github/workflows',
  'AGENTS.md',
  'Dockerfile',
  'GLOSSARY.md',
  'GLOSSARY.zh-CN.md',
  'MEMORY.md',
  'MEMORY.zh-CN.md',
  'README.md',
  'README.zh-CN.md',
  'apps',
  'assets/brand',
  'compose.yaml',
  'clients/desktop',
  'crates/chat-cli',
  'crates/client-core',
  'crates/history-import',
  'crates/local-host',
  'crates/workspace-tools',
  'deploy',
  'docs/README.md',
  'docs/README.zh-CN.md',
  'docs/adr',
  'docs/agents',
  'docs/design',
  'docs/guides',
  'docs/images',
  'e2e',
  'examples/chat-plugins',
  'examples/cluster-plugins',
  'package-lock.json',
  'package.json',
  'packages',
  'playwright.config.ts',
  'prototype/delivery',
  'scripts',
  'services/chat',
  'services/delivery',
  'tests',
  'tsconfig.base.json',
  'tsconfig.json',
]

export function trackedFiles(tree: string) {
  const seen = new Set<string>()
  for (const record of tree.split('\0')) {
    if (!record) continue
    const path = /^100(?:644|755) blob [a-f0-9]{40,64}\t([A-Za-z0-9._/-]+)$/.exec(record)?.[1]
    if (!path || !productPaths.some((p) => path === p || path.startsWith(p + '/')))
      throw Error('Unexpected file type or path in product tree')
    const normalized = path.toLowerCase()
    if (seen.has(normalized)) throw Error('Conflicting product paths')
    seen.add(normalized)
    if (
      normalized
        .split('/')
        .some(
          (p) =>
            [
              '',
              '.',
              '..',
              '.git',
              '.agents',
              '.claude',
              '.data',
              '.vibeone',
              'node_modules',
              'secrets',
              'dist',
              'target',
              '.npmrc',
              'credentials',
              'id_rsa',
              'id_ed25519',
            ].includes(p) || p.startsWith('.env'),
        ) ||
      /\.(?:key|pem|pfx|p12|jks|sqlite.*|db|log|local\.json|tar|tgz|zip|bak)$/.test(normalized) ||
      (normalized.endsWith('.setup.json') && path !== 'deploy/examples/company.setup.json')
    )
      throw Error('Refusing generated data or a sensitive path in the product tree')
  }
  if (!seen.has('package-lock.json') || !seen.has('package.json'))
    throw Error('Missing product manifests')
  return seen.size
}

const standard = [
  'VibeOne.tar.gz',
  'README.md',
  'README.zh-CN.md',
  'manifest.json',
  'preview.html',
  'compose.yaml',
  'contracts/openapi.json',
  'contracts/command.schema.json',
  'contracts/project.schema.json',
  'contracts/setup.schema.json',
  ...scopes.map((scope) => 'sbom/' + scope + '.cdx.json'),
]
export type Pins = SignerOptions & {
  revision?: string
  sha256?: string
  platform?: string
  imageSbom?: boolean
}
export function platformArch(platform?: string) {
  if (platform === undefined) return undefined
  if (platform !== 'linux/arm64' && platform !== 'linux/amd64')
    throw Error('Expected --platform linux/arm64 or linux/amd64')
  return platform.slice(6)
}
const previousRelease = 'io.vibeone.release.v1'
export const releaseFormat = 'io.vibeone.release.v2'
export const scannedFormat = 'io.vibeone.release.v3'
export const acceptanceFiles = ['ACCEPTANCE.md', 'ACCEPTANCE.zh-CN.md']
function regular(path: string, limit = Number.MAX_SAFE_INTEGER) {
  const file = lstatSync(path)
  if (!file.isFile() || file.nlink !== 1) throw Error('Expected an unlinked regular file')
  if (!file.size || file.size > limit) throw Error('Empty or oversized file')
}
function payload(root: string, pins: Pins) {
  const arch = platformArch(pins.platform)
  if (!lstatSync(root).isDirectory()) throw Error('Expected a directory')
  const paths: string[] = []
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (item.name === 'contracts' || item.name === 'sbom') {
      if (!item.isDirectory()) throw Error('Expected a package subdirectory')
      for (const file of readdirSync(join(root, item.name), { withFileTypes: true })) {
        if (!file.isFile()) throw Error('Expected a regular file')
        paths.push(item.name + '/' + file.name)
      }
    } else {
      if (!item.isFile()) throw Error('Expected a regular file')
      if (item.name !== 'SHA256SUMS') paths.push(item.name)
    }
  }
  regular(join(root, 'manifest.json'), 8192)
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  const scanned = manifest?.format === scannedFormat
  const release =
    manifest?.format === previousRelease || manifest?.format === releaseFormat || scanned
  if ((pins.imageSbom && !scanned) || (scanned && !manifest.image))
    throw Error('Expected a release with a service image inventory')
  if (
    (manifest?.format !== 'io.vibeone.pilot.v1' && !release) ||
    (release &&
      (!Number.isSafeInteger(manifest.sourceFiles) ||
        manifest.sourceFiles < 2 ||
        Object.keys(manifest).some(
          (k) => !['format', 'revision', 'version', 'sourceFiles', 'image'].includes(k),
        ))) ||
    typeof manifest.revision !== 'string' ||
    typeof manifest.version !== 'string' ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(manifest.revision) ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version)
  )
    throw Error('Invalid release manifest')
  if (pins.revision !== undefined && manifest.revision !== pins.revision)
    throw Error('Release revision mismatch')
  if (arch && manifest.image?.architecture !== arch) throw Error('Release platform mismatch')
  const expected = [...standard, ...(release ? acceptanceFiles : [])]
  if (manifest.format === releaseFormat || scanned) expected.push('install.html')
  if (scanned) expected.push(imageInventoryFile)
  if (manifest.image !== undefined) {
    const tag = 'vibeone:' + manifest.version + '-' + manifest.revision.slice(0, 12)
    if (
      typeof manifest.image?.id !== 'string' ||
      typeof manifest.image.architecture !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(manifest.image.id) ||
      manifest.image.os !== 'linux' ||
      !/^[a-z0-9_]+$/.test(manifest.image.architecture) ||
      (release &&
        (!['arm64', 'amd64'].includes(manifest.image.architecture) ||
          Object.keys(manifest.image).some(
            (k) => !['id', 'architecture', 'os', 'tag'].includes(k),
          ))) ||
      (manifest.image.tag !== tag &&
        !(release && manifest.image.tag === tag + '-' + manifest.image.architecture))
    )
      throw Error('Invalid release image identity')
    if (release) expected.push('manage.sh')
    expected.push('service.tar')
  }
  if (paths.length !== expected.length || paths.some((p) => !expected.includes(p)))
    throw Error('Incomplete or unexpected package contents')
  return { paths: paths.sort(), scanned, manifest }
}

export async function checksumList(root: string, pins: Pins = {}) {
  const lines: string[] = []
  const { paths, scanned, manifest } = payload(root, pins)
  let report: Parameters<typeof verifyImageInventory>[0] | undefined
  let imageDigest: string | undefined
  for (const file of paths) {
    const path = join(root, file)
    regular(path, file === imageInventoryFile ? inventoryLimit : undefined)
    let digest: string
    if (file === imageInventoryFile) {
      const raw = readFileSync(path)
      report = JSON.parse(raw.toString('utf8'))
      digest = createHash('sha256').update(raw).digest('hex')
    } else digest = await fileDigest(path)
    if (file === 'service.tar') imageDigest = digest
    lines.push(digest + '  ' + file)
  }
  if (scanned) {
    if (!report || !imageDigest) throw Error('Missing service image inventory')
    verifyImageInventory(report, manifest, imageDigest)
  }
  return lines.join('\n') + '\n'
}

export async function verifyPackage(root: string, pins: Pins = {}) {
  if (!lstatSync(root).isDirectory()) throw Error('Expected a directory')
  const path = join(root, 'SHA256SUMS')
  regular(path, 8192)
  const list = readFileSync(path)
  const sha256 = createHash('sha256').update(list).digest('hex')
  if (pins.sha256 !== undefined && sha256 !== pins.sha256)
    throw Error('Independent SHA256SUMS digest mismatch')
  verifySigner(root, list, pins)
  const expected = await checksumList(root, pins)
  if (!list.equals(Buffer.from(expected))) throw Error('Release checksum mismatch')
  return sha256
}
