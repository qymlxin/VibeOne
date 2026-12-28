// Build an optional, standalone source tree. Never install or load its dependencies here.
import { isUtf8 } from 'node:buffer'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const source = [
  'claude.ts',
  'codex.ts',
  'decisions.ts',
  'doctor.ts',
  'host.ts',
  'main.ts',
  'node.ts',
  'public.ts',
  'session-roots.ts',
  'settings.ts',
]
const direct = ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk', 'zod']
const version = /^\d+\.\d+\.\d+$/
// Permit only the numeric registry range forms used by the reviewed lock.
const rangeSpec = /^[<>=^~]{0,2} ?[0-9][<>=.0-9^~| -]*$/
const fields = new Set([
  'version',
  'resolved',
  'integrity',
  'license',
  'engines',
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'os',
  'cpu',
  'optional',
  'peer',
  'bin',
  'name',
  'funding',
])

async function input(root, name, limit = 1024 * 1024) {
  const path = join(root, name)
  if ((await realpath(dirname(path))) !== dirname(path)) throw Error('Linked node kit directory')
  const stat = await lstat(path, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n || stat.size <= 0n || stat.size > limit)
    throw Error('Expected an ordinary bounded node kit file')
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await handle.stat({ bigint: true })
    if (
      !before.isFile() ||
      before.dev !== stat.dev ||
      before.ino !== stat.ino ||
      before.nlink !== 1n
    )
      throw Error('Changed node kit input')
    const buffer = Buffer.alloc(Number(stat.size) + 1)
    const { bytesRead } = await handle.read(buffer)
    const bytes = buffer.subarray(0, bytesRead)
    const after = await handle.stat({ bigint: true })
    if (
      BigInt(bytesRead) !== stat.size ||
      after.ctimeNs !== stat.ctimeNs ||
      !isUtf8(bytes) ||
      bytes.includes(0)
    )
      throw Error('Invalid node kit input')
    return bytes
  } finally {
    await handle.close()
  }
}

function checkCommands(bin) {
  if (bin === undefined) return
  if (!bin || typeof bin !== 'object' || Array.isArray(bin)) throw Error('Invalid npm bin')
  for (const [command, file] of Object.entries(bin)) {
    if (
      !/^[a-z0-9][a-z0-9_-]*$/i.test(command) ||
      typeof file !== 'string' ||
      !/^bin\/[a-z0-9][a-z0-9._-]*$/i.test(file)
    )
      throw Error('Invalid npm command path')
  }
}

function checkPackage(id, spec, entry) {
  checkCommands(entry.bin)
  const name = entry.name ?? id
  const tarball = name.split('/').at(-1) + '-' + entry.version + '.tgz'
  const expected = 'https://registry.npmjs.org/' + name + '/-/' + tarball
  // The official Codex launcher uses npm aliases for platform tarballs.
  const supported =
    name === id
      ? rangeSpec.test(spec) &&
        version.test(entry.version) &&
        (!version.test(spec) || spec === entry.version)
      : name === '@openai/codex' &&
        id === name + '-' + entry.version.split('-').slice(1).join('-') &&
        spec === 'npm:' + name + '@' + entry.version &&
        /^\d+\.\d+\.\d+-(darwin|linux|win32)-(arm64|x64)$/.test(entry.version)
  if (
    !supported ||
    entry.resolved !== expected ||
    !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(entry.integrity) ||
    Object.keys(entry).some((field) => !fields.has(field))
  )
    throw Error('Unreviewed node dependency')
}

function manifests(runner, lock, claudeOnly = false) {
  const { packages } = lock
  const owner = packages['apps/runner']
  const { dependencies } = runner
  if (
    lock.lockfileVersion !== 3 ||
    owner.name !== '@vibeone/runner' ||
    runner.name !== owner.name ||
    !version.test(owner.version) ||
    runner.version !== owner.version ||
    !isDeepStrictEqual(Object.keys(dependencies).sort(), direct) ||
    !isDeepStrictEqual(dependencies, owner.dependencies) ||
    direct.some(
      (id) => !version.test(dependencies[id]) || packages['apps/runner/node_modules/' + id],
    )
  )
    throw Error('Runner manifest and lock must agree on the reviewed direct dependencies')

  // Follow the repository's nested placements, then walk up to hoisted packages.
  const selected = new Set()
  function visit(parent, id, spec, optionalPeer = false) {
    if (!/^(?:@[a-z0-9_-]+\/)?[a-z0-9_-][a-z0-9._-]*$/i.test(id) || typeof spec !== 'string')
      throw Error('Invalid node dependency')
    // Optional peers remain in the metadata but never introduce a new package.
    if (optionalPeer) {
      if (!rangeSpec.test(spec)) throw Error('Invalid optional peer')
      return
    }
    let path
    for (;;) {
      path = (parent ? parent + '/' : '') + 'node_modules/' + id
      if (Object.hasOwn(packages, path)) break
      if (!parent) throw Error('Incomplete node dependency lock')
      parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/node_modules/')))
    }
    const entry = packages[path]
    checkPackage(id, spec, entry)
    if (selected.has(path)) return
    selected.add(path)
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [child, range] of Object.entries(entry[field] ?? {})) {
        const optional =
          field === 'peerDependencies' && entry.peerDependenciesMeta?.[child]?.optional === true
        visit(path, child, range, optional)
      }
    }
  }
  const roots = claudeOnly ? direct.filter((id) => id !== '@openai/codex-sdk') : direct
  for (const id of roots) visit('', id, dependencies[id])
  // Keep all release targets even when assembling on a different platform.
  const platforms = ['@anthropic-ai/claude-agent-sdk']
  if (!claudeOnly) platforms.push('@openai/codex')
  for (const sdk of platforms) {
    for (const target of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']) {
      if (!selected.has('node_modules/' + sdk + '-' + target))
        throw Error('Missing SDK platform lock')
    }
  }
  const name = claudeOnly ? '@vibeone/personal-claude' : '@vibeone/chat-node-source'
  const root = {
    name,
    version: runner.version,
    dependencies: claudeOnly
      ? Object.fromEntries(roots.map((id) => [id, dependencies[id]]))
      : dependencies,
    engines: { node: '>=22.18.0' },
  }
  const entries = [...selected].sort().map((path) => [path, packages[path]])
  const json = (obj) => JSON.stringify(obj, null, 2) + '\n'
  return new Map([
    ['package.json', json({ ...root, private: true, type: 'module' })],
    [
      'package-lock.json',
      json({
        name,
        version: root.version,
        lockfileVersion: 3,
        requires: true,
        packages: { '': root, ...Object.fromEntries(entries) },
      }),
    ],
  ])
}

async function reviewed(root, claudeOnly) {
  return manifests(
    JSON.parse(await input(root, 'apps/runner/package.json')),
    JSON.parse(await input(root, 'package-lock.json', 8 * 1024 * 1024)),
    claudeOnly,
  )
}

// The desktop already ships the Codex distribution. Only prepare metadata for
// the other SDK, retaining the same package policy as the independent kit.
export async function claudeManifests() {
  return reviewed(await realpath(fileURLToPath(new URL('../', import.meta.url))), true)
}

// The caller owns this private, empty staging directory, including cleanup on failure.
export async function prepareNodeKit(dir) {
  if (
    !isAbsolute(dir) ||
    dir !== resolve(dir) ||
    !(await lstat(dir)).isDirectory() ||
    (await readdir(dir)).length
  )
    throw Error('Expected an empty absolute node kit directory')
  const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
  const files = await reviewed(root, false)
  for (const guide of ['README.md', 'README.zh-CN.md'])
    files.set(guide, await input(root, 'deploy/chat/node-kit/' + guide))
  for (const name of source)
    files.set('chat/' + name, await input(root, 'apps/runner/chat/' + name))
  await mkdir(join(dir, 'chat'))
  for (const [path, data] of files)
    await writeFile(join(dir, path), data, { flag: 'wx', mode: 0o644 })
  return [...files.keys()]
}
