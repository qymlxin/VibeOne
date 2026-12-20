import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { sha256 } from '../../../packages/contracts/runtime.ts'

const kind = 'application/vnd.vibeone.release.v1'
const manifestType = 'application/vnd.oci.image.manifest.v1+json'
const emptyType = 'application/vnd.oci.empty.v1+json'
const fileType = 'application/vnd.vibeone.release.file.v1'
const nameKey = 'org.opencontainers.image.title'
const modeKey = 'io.vibeone.executable'
const maxFiles = 8192,
  maxBytes = 1024 ** 3,
  maxManifest = 6 * 1024 * 1024
export function hash(data: Buffer | string) {
  return 'sha256:' + createHash('sha256').update(data).digest('hex')
}
function safeName(path: string) {
  const parts = path.split('/')
  return (
    path.length <= 420 &&
    parts.length <= 32 &&
    parts.every(
      (part) =>
        /^[a-zA-Z0-9_@.-][a-zA-Z0-9_@.+ -]{0,159}$/.test(part) &&
        part.trim() === part &&
        !['.', '..', '.git', '.ssh', '.npmrc', '.netrc'].includes(part.toLowerCase()) &&
        !/^\.env(?:\.|$)/i.test(part),
    )
  )
}
const layer = z.strictObject({
  mediaType: z.literal(fileType),
  digest: sha256,
  size: z.int().min(0).max(maxBytes),
  annotations: z.strictObject({
    [nameKey]: z.string().refine(safeName),
    [modeKey]: z.enum(['true', 'false']),
  }),
})
const config = { mediaType: emptyType, digest: hash('{}'), size: 2 }
const manifest = z.strictObject({
  schemaVersion: z.literal(2),
  mediaType: z.literal(manifestType),
  artifactType: z.literal(kind),
  config: z.strictObject({
    mediaType: z.literal(emptyType),
    digest: z.literal(config.digest),
    size: z.literal(2),
  }),
  layers: z.array(layer).min(1).max(maxFiles),
})
function blob(root: string, digest: string) {
  return join(root, 'blobs', 'sha256', sha256.parse(digest).slice(7))
}
function withinBudget(total: number, count: number) {
  if (total > maxBytes || count > maxFiles) throw Error('Release exceeds local bundle limits')
}
async function regular(path: string, size?: number) {
  const info = await lstat(path)
  if (!info.isFile() || (size !== undefined && info.size !== size))
    throw Error('Expected a regular release file')
  return info
}
async function fileDigest(path: string, signal?: AbortSignal) {
  const sum = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) sum.update(chunk)
  return 'sha256:' + sum.digest('hex')
}
async function inventory(root: string, signal?: AbortSignal) {
  const files: z.infer<typeof layer>[] = []
  let total = 0,
    visited = 0
  async function walk(prefix: string) {
    signal?.throwIfAborted()
    const entries = await readdir(join(root, prefix))
    for (const part of entries.sort()) {
      signal?.throwIfAborted()
      const name = prefix + part
      if (++visited > maxFiles * 2 || !safeName(name)) throw Error('Invalid file name in release')
      const path = join(root, name),
        info = await lstat(path)
      if (info.isDirectory()) {
        await walk(name + '/')
        continue
      }
      if (!info.isFile() || info.nlink !== 1) throw Error('No links or special files in release')
      total += info.size
      withinBudget(total, files.length + 1)
      files.push({
        mediaType: fileType,
        digest: await fileDigest(path, signal),
        size: info.size,
        annotations: { [nameKey]: name, [modeKey]: info.mode & 0o111 ? 'true' : 'false' },
      })
    }
  }
  if (!(await lstat(root)).isDirectory()) throw Error('Expected a release directory')
  await walk('')
  const bytes = JSON.stringify(
    manifest.parse({
      schemaVersion: 2,
      mediaType: manifestType,
      artifactType: kind,
      config,
      layers: files,
    }),
  )
  if (Buffer.byteLength(bytes) > maxManifest) throw Error('Manifest too large')
  return { digest: hash(bytes), bytes, files }
}
export function releaseDirectory(releases: string, digest: string) {
  return join(releases, sha256.parse(digest).slice(7))
}
async function verified(releases: string, digest: string, signal?: AbortSignal) {
  const dir = releaseDirectory(releases, digest)
  const result = await inventory(dir, signal)
  signal?.throwIfAborted()
  if (result.digest !== digest) throw Error('Release contents changed')
  return { dir, files: result.files }
}
export async function verifyBundle(releases: string, digest: string, signal?: AbortSignal) {
  return (await verified(releases, digest, signal)).dir
}
export async function verifiedAsset(
  releases: string,
  digest: string,
  file: string,
  signal?: AbortSignal,
) {
  const { dir, files } = await verified(releases, digest, signal)
  const asset = files.find((entry) => entry.annotations[nameKey] === file)
  if (!asset) throw Error('Missing release asset')
  return { path: join(dir, file), checksum: asset.digest }
}
// Emit a deterministic OCI image layout. One descriptor per file avoids unpacking tar archives.
export async function packBundle(source: string, output: string) {
  const root = resolve(source),
    layout = resolve(output)
  if (layout === root || layout.startsWith(root + '/'))
    throw Error('Layout must be outside the source directory')
  const { bytes, digest, files } = await inventory(root)
  await mkdir(layout, { mode: 0o700 })
  try {
    await mkdir(join(layout, 'blobs', 'sha256'), { recursive: true })
    const written = new Set<string>()
    for (const file of files) {
      if (written.has(file.digest)) continue
      const target = blob(layout, file.digest)
      await copyFile(join(root, file.annotations[nameKey]), target, constants.COPYFILE_EXCL)
      await regular(target, file.size)
      if ((await fileDigest(target)) !== file.digest) throw Error('Source changed during packing')
      written.add(file.digest)
    }
    if (!written.has(config.digest)) await writeFile(blob(layout, config.digest), '{}')
    await writeFile(blob(layout, digest), bytes)
    await writeFile(join(layout, 'oci-layout'), JSON.stringify({ imageLayoutVersion: '1.0.0' }))
    const descriptor = {
      mediaType: manifestType,
      artifactType: kind,
      digest,
      size: Buffer.byteLength(bytes),
    }
    await writeFile(
      join(layout, 'index.json'),
      JSON.stringify({
        schemaVersion: 2,
        mediaType: 'application/vnd.oci.image.index.v1+json',
        manifests: [descriptor],
      }),
    )
    return digest
  } catch (error) {
    await rm(layout, { recursive: true, force: true })
    throw error
  }
}
// The trusted digest comes from CI. Never let an index, tag or annotation select a version.
export async function stageBundle(layout: string, releases: string, digest: string) {
  const final = releaseDirectory(releases, digest),
    source = blob(layout, digest)
  if ((await regular(source)).size > maxManifest) throw Error('Manifest too large')
  const bytes = await readFile(source)
  if (hash(bytes) !== digest) throw Error('Manifest digest mismatch')
  const { layers } = manifest.parse(JSON.parse(bytes.toString('utf8')))
  await regular(blob(layout, config.digest), 2)
  if ((await fileDigest(blob(layout, config.digest))) !== config.digest)
    throw Error('Invalid OCI config')
  withinBudget(
    layers.reduce((sum, row) => sum + row.size, 0),
    layers.length,
  )
  await mkdir(releases, { mode: 0o750, recursive: true })
  if (!(await lstat(releases)).isDirectory()) throw Error('Expected a release store')
  if (await lstat(final).catch(() => undefined)) return verifyBundle(releases, digest)
  const temp = await mkdtemp(join(releases, '.staging-'))
  try {
    for (const file of layers) {
      const from = blob(layout, file.digest),
        to = join(temp, file.annotations[nameKey])
      await regular(from, file.size)
      const parent = dirname(to)
      await mkdir(parent, { mode: 0o750, recursive: true })
      for (let dir = parent; dir !== temp; dir = dirname(dir)) await chmod(dir, 0o750)
      await copyFile(from, to, constants.COPYFILE_EXCL)
      await chmod(to, file.annotations[modeKey] === 'true' ? 0o550 : 0o440)
    }
    if ((await inventory(temp)).digest !== digest)
      throw Error('Release contents do not match manifest')
    await chmod(temp, 0o750)
    await rename(temp, final)
    return final
  } catch (error) {
    await rm(temp, { recursive: true, force: true })
    throw error
  }
}
