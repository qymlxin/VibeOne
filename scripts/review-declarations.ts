// Review the declaration fields of an independently verified, read-only v3 kit.
// No interpretation of license terms or external lookups.
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { scopes } from './inventory.ts'
import { platformArch, verifyPackage } from './pilot-files.ts'
import { inventoryLimit } from './service-inventory.ts'

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unsupported declaration inventory')
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && value.trim().length > 0
}

function classify(input: unknown) {
  if (input === undefined) return 'missing'
  check(Array.isArray(input) && input.length <= 256)
  if (!input.length) return 'missing'
  let named = false
  for (const choice of input) {
    record(choice)
    if (Object.hasOwn(choice, 'expression')) {
      check(input.length === 1 && text(choice.expression) && !Object.hasOwn(choice, 'license'))
      return 'expression'
    }
    const item = choice.license
    record(item)
    if (Object.hasOwn(item, 'name')) {
      check(text(item.name) && !Object.hasOwn(item, 'id'))
      named = true
    } else check(text(item.id))
  }
  return named ? 'named' : 'identifiers'
}

export function reviewDeclarations(doc: unknown) {
  record(doc)
  check(
    doc.bomFormat === 'CycloneDX' && text(doc.specVersion) && /^1[.][567]$/.test(doc.specVersion),
  )
  check(
    Array.isArray(doc.components) && doc.components.length > 0 && doc.components.length <= 100_000,
  )
  const counts = { files: 0, missing: 0, named: 0, expression: 0, identifiers: 0 }
  const review = []
  for (const [index, component] of doc.components.entries()) {
    record(component)
    check(!Object.hasOwn(component, 'components'))
    if (component.type === 'file') {
      counts.files++
      continue
    }
    const { type, name, version } = component
    check(text(type) && /^[a-z-]{1,48}$/.test(type))
    check(
      text(name) &&
        /^(?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9_+.-]{1,256}$/.test(name) &&
        name.length <= 384 &&
        name !== '.' &&
        name !== '..',
    )
    check(text(version) && /^[a-zA-Z0-9_+.:~-]{1,256}$/.test(version))
    const category = classify(component.licenses)
    counts[category]++
    if (category !== 'identifiers') review.push({ index, type, name, version, category })
  }
  check(counts.files < doc.components.length)
  return { specVersion: doc.specVersion, entries: doc.components.length, counts, review }
}

function read(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit)
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.length) {
      const count = readSync(fd, data, offset, data.length - offset, null)
      check(count > 0)
      offset += count
    }
    check(readSync(fd, Buffer.alloc(1), 0, 1, null) === 0)
    return data
  } finally {
    closeSync(fd)
  }
}

function digest(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

export async function inventoryReview(args: string[]) {
  const option = { type: 'string' } as const
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    strict: true,
    allowPositionals: false,
    options: { dir: option, platform: option, revision: option, sha256: option },
  })
  const { dir, platform, revision, sha256 } = values
  check(tokens.length === 4 && dir && platformArch(platform))
  check(revision && /^[0-9a-f]{40}$/.test(revision))
  check(sha256 && /^[0-9a-f]{64}$/.test(sha256))
  const root = resolve(dir)
  await verifyPackage(root, { platform, revision, sha256, imageSbom: true })
  const list = read(join(root, 'SHA256SUMS'), 8192)
  check(digest(list) === sha256)
  const lines = new Set(list.toString('utf8').split('\n'))
  const inventories = [...scopes, 'service'].map((scope) => {
    const file = 'sbom/' + scope + '.cdx.json'
    const bytes = read(join(root, file), inventoryLimit)
    const hash = digest(bytes)
    check(lines.has(hash + '  ' + file))
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { scope, file, sha256: hash, ...reviewDeclarations(JSON.parse(raw)) }
  })
  return {
    format: 'io.vibeone.declaration-review.v1',
    revision,
    platform,
    listSha256: sha256,
    signature: 'not-checked',
    rights: 'not-assessed',
    inventories,
  }
}

if (import.meta.main) {
  try {
    const report = await inventoryReview(process.argv.slice(2))
    console.log(JSON.stringify(report, null, 2))
  } catch {
    console.error(
      'Cannot review declarations. Check --dir, --revision, --platform, --sha256 and the seven v3 inventories.',
    )
    process.exitCode = 1
  }
}
