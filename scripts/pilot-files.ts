import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { scopes } from './inventory.ts'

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
  'deploy',
  'docs/README.md',
  'docs/README.zh-CN.md',
  'docs/adr',
  'docs/agents',
  'docs/design',
  'docs/guides',
  'docs/images',
  'e2e',
  'package-lock.json',
  'package.json',
  'packages',
  'playwright.config.ts',
  'prototype/delivery',
  'scripts',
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
function payload(root: string) {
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
  if (lstatSync(join(root, 'manifest.json')).size > 8192) throw Error('Oversized manifest')
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  if (
    manifest?.format !== 'io.vibeone.pilot.v1' ||
    typeof manifest.revision !== 'string' ||
    typeof manifest.version !== 'string' ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(manifest.revision) ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version)
  )
    throw Error('Invalid pilot manifest')
  const expected = [...standard]
  if (manifest.image !== undefined) {
    if (
      typeof manifest.image?.id !== 'string' ||
      typeof manifest.image.architecture !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(manifest.image.id) ||
      manifest.image.os !== 'linux' ||
      !/^[a-z0-9_]+$/.test(manifest.image.architecture) ||
      manifest.image.tag !== 'vibeone:' + manifest.version + '-' + manifest.revision.slice(0, 12)
    )
      throw Error('Invalid pilot image identity')
    expected.push('service.tar')
  }
  if (paths.length !== expected.length || paths.some((p) => !expected.includes(p)))
    throw Error('Incomplete or unexpected package contents')
  return paths.sort()
}

export async function checksumList(root: string) {
  const lines: string[] = []
  for (const file of payload(root)) {
    const path = join(root, file)
    if (!lstatSync(path).size) throw Error('Empty handoff file ' + file)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    lines.push(hash.digest('hex') + '  ' + file)
  }
  return lines.join('\n') + '\n'
}

export async function verifyPackage(root: string) {
  const expected = await checksumList(root)
  const path = join(root, 'SHA256SUMS')
  const file = lstatSync(path)
  if (
    !file.isFile() ||
    file.size !== Buffer.byteLength(expected) ||
    readFileSync(path, 'utf8') !== expected
  )
    throw Error('Pilot checksum mismatch')
}
