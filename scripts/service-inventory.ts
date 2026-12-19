import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const imageInventoryFile = 'sbom/service.cdx.json'
export const inventoryLimit = 32 * 1024 * 1024
type Target = {
  revision: string
  version: string
  image: { id: string; architecture: string; os: string }
}
type Property = { name: string; value: string }
type Entry = { name: string; type: string; version?: string; purl?: string }
type Cdx = {
  bomFormat: string
  specVersion: string
  metadata: { component: Entry; tools: { components: Entry[] }; properties: Property[] }
  components: Entry[]
}

export async function fileDigest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function identity(target: Target, digest: string) {
  return [
    { name: 'vibeone:service:archive:sha256', value: digest },
    { name: 'vibeone:service:image:id', value: target.image.id },
    { name: 'vibeone:service:platform', value: target.image.os + '/' + target.image.architecture },
  ]
}

// Cross-check scanner observations as well as the distributor's additional properties.
export function verifyImageInventory(report: Cdx, target: Target, digest: string) {
  const meta = report?.metadata
  const packages = report?.components
  if (
    report?.bomFormat !== 'CycloneDX' ||
    !['1.5', '1.6', '1.7'].includes(report.specVersion) ||
    meta?.component?.type !== 'container' ||
    meta.component.name !== 'service.tar' ||
    !/^sha256:[0-9a-f]{64}$/.test(meta.component.version ?? '') ||
    !Array.isArray(meta.tools?.components) ||
    !meta.tools.components.some(
      (tool) =>
        tool?.name === 'syft' &&
        tool.type === 'application' &&
        typeof tool.version === 'string' &&
        tool.version.length > 0,
    ) ||
    !Array.isArray(meta.properties) ||
    !Array.isArray(packages) ||
    packages.some(
      (item) =>
        !item ||
        typeof item.name !== 'string' ||
        typeof item.type !== 'string' ||
        (item.purl !== undefined && typeof item.purl !== 'string'),
    )
  )
    throw Error('Invalid service image inventory')
  for (const expected of [
    ...identity(target, digest),
    { name: 'syft:image:labels:org.opencontainers.image.revision', value: target.revision },
    { name: 'syft:image:labels:org.opencontainers.image.version', value: target.version },
  ]) {
    const entries = meta.properties.filter((p) => p?.name === expected.name)
    if (entries.length !== 1 || entries[0]?.value !== expected.value)
      throw Error('Service inventory identity mismatch')
  }
  const architectures = new Set<string>()
  for (const p of packages) {
    if (p.purl?.startsWith('pkg:deb/')) {
      const arch = new URLSearchParams(p.purl.split('?')[1]).get('arch')
      if (arch && arch !== 'all') architectures.add(arch)
    }
  }
  const npm = packages.filter((item) => item.purl?.startsWith('pkg:npm/'))
  // Older handoffs can still be inspected and restored. New builds carry the Node runtime alone.
  const legacyRuntime = /^0\.(?:[012]\.\d+|3\.0)$/.test(target.version)
  if (
    !legacyRuntime &&
    packages.some(
      (p) =>
        (p.type === 'application' || p.type === 'library') &&
        (/^(?:npm|npx|corepack|yarn|yarnpkg|pnpm)$/.test(p.name) ||
          /^pkg:npm\/(?:npm|npx|corepack|yarn|yarnpkg|pnpm)(?:@|$)/.test(p.purl ?? '')),
    )
  )
    throw Error('Unexpected JavaScript package manager in service inventory')
  if (
    architectures.size !== 1 ||
    !architectures.has(target.image.architecture) ||
    !packages.some((p) => p.type === 'operating-system' && p.name === 'debian') ||
    !packages.some((p) => p.type === 'application' && p.name === 'node') ||
    !npm.some((p) => p.name === '@vibeone/server' && p.version === target.version) ||
    !npm.some((p) => p.name === 'fastify') ||
    npm.some((p) => /^@(?:openai\/codex|anthropic-ai\/claude-agent-sdk)(?:-|$)/.test(p.name))
  )
    throw Error('Unexpected service inventory components or architecture')
}

export async function scanImage(root: string, target: Target) {
  const home = mkdtempSync(join(tmpdir(), 'vo-image-scan-'))
  try {
    const digest = await fileDigest(join(root, 'service.tar'))
    const raw = execFileSync(
      'syft',
      ['scan', 'docker-archive:service.tar', '--output', 'cyclonedx-json', '--quiet'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: inventoryLimit,
        timeout: 300_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          TMPDIR: home,
          XDG_CONFIG_HOME: home,
          SYFT_CHECK_FOR_APP_UPDATE: 'false',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    const report = JSON.parse(raw) as Cdx
    if (!Array.isArray(report?.metadata?.properties)) throw Error('Missing service image labels')
    report.metadata.properties.push(...identity(target, digest))
    verifyImageInventory(report, target, digest)
    return report
  } finally {
    rmSync(home, { force: true, recursive: true })
  }
}
