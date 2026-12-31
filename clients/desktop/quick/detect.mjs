import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs'
import { opendir, realpath } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const standard = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
// Project-aware Volta, asdf and mise shims can resolve to a different
// runtime in the selected checkout. Don't grant those shims a credential.
const local = [
  '.local/bin',
  '.node/node_global/bin',
  '.npm-global/bin',
  '.bun/bin',
  'bin',
  'Library/pnpm',
  '.local/share/pnpm',
  '.local/share/fnm/aliases/default/bin',
  '.yarn/bin',
]

// NVM installs global npm commands per Node version. Only enumerate this
// specific version level when ordinary paths missed a command. Bound both
// the directory reads and file probes. Never load a profile or run nvm.
async function nodeBins(home) {
  const root = join(home, '.nvm/versions/node')
  const bins = []
  try {
    if ((await realpath(root)) !== root) return bins
    let count = 0
    for await (const entry of await opendir(root, { bufferSize: 8 })) {
      if (++count > 64) break
      if (!entry.isDirectory() || !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(entry.name)) continue
      const bin = join(root, entry.name, 'bin')
      if ((await realpath(bin).catch(() => null)) === bin) bins.push(bin)
    }
  } catch {
    // An absent or inaccessible NVM directory is normal.
  }
  return bins
}

function safePath(path) {
  if (
    !isAbsolute(path) ||
    resolve(path) !== path ||
    /[:\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) ||
    /\/(?:VibeOne-(?:personal|local)-v1|\.git|\.codex|\.claude|\.ssh|node_modules\/\.bin)\//i.test(
      path,
    ) ||
    /\/(?:\.volta\/bin|\.asdf\/shims|\.local\/share\/mise\/shims)\//i.test(path)
  )
    throw Error('sdk')
  const dir = statSync(dirname(path))
  if (dir.mode & 0o002 || (dir.uid !== 0 && dir.uid !== process.getuid())) throw Error('sdk')
}

// Pin both names so replacing an installer link or its target invalidates the selection.
function snapshot(path) {
  safePath(path)
  const link = lstatSync(path, { bigint: true })
  const target = realpathSync(path)
  if (target !== path) safePath(target)
  const file = lstatSync(target, { bigint: true })
  const owner = BigInt(process.getuid())
  if (
    !file.isFile() ||
    !file.size ||
    file.mode & 0o6022n ||
    [link.uid, file.uid].some((uid) => uid !== 0n && uid !== owner)
  )
    throw Error('sdk')
  accessSync(target, constants.X_OK)
  const identity = [link.dev, link.ino, link.ctimeNs, file.dev, file.ino, file.ctimeNs].join(':')
  return { path, target, identity }
}

const roots = (home, system = standard) =>
  new Set([...local.map((dir) => join(home, dir)), ...system])

function command(path, nodeDirs) {
  const cli = snapshot(path)
  if (!/\.[cm]?js$/i.test(cli.target)) return cli
  // npm scripts require node. A custom npm prefix may not install a sibling
  // node. Search only known directories, and never ignore an unsafe sibling.
  const bin = dirname(path)
  for (const dir of new Set([bin, ...nodeDirs])) {
    try {
      return { ...cli, node: snapshot(join(dir, 'node')) }
    } catch (error) {
      if (dir === bin && error.code !== 'ENOENT') throw error
    }
  }
  throw Error('sdk')
}

function knownDirectory(dir, home, known) {
  if (known.has(dir)) return true
  const version = dirname(dir)
  return (
    dirname(version) === join(home, '.nvm/versions/node') &&
    /^v\d+\.\d+\.\d+$/.test(basename(version)) &&
    basename(dir) === 'bin' &&
    realpathSync(dir) === dir
  )
}

// Check at admission, on grant handoff and again inside the private worker.
// Neither a page nor the worker's caller gets to add installation directories.
export function verifyExecutables(value, { home, workspace, codex, claude }) {
  try {
    const known = roots(home)
    const expected = {}
    const inside = (p) => p === workspace || p.startsWith(workspace + sep)
    for (const name of ['codex', 'claude']) {
      if (!(name === 'codex' ? codex : claude)) continue
      const { path, node } = value[name]
      if (basename(path) !== name || !knownDirectory(dirname(path), home, known)) throw Error()
      const bins = node ? [dirname(node.path)] : []
      if (bins.some((dir) => !knownDirectory(dir, home, known))) throw Error()
      const cli = command(path, bins)
      for (const file of [cli, cli.node]) {
        if (file && [file.path, file.target, realpathSync(dirname(file.path))].some(inside))
          throw Error()
      }
      expected[name] = cli
    }
    if (!isDeepStrictEqual(value, expected)) throw Error()
  } catch {
    throw Error('sdk')
  }
}

// Detection only inspects metadata. A match says nothing about login.
export function detector(home, path = '', system = standard) {
  // PATH may rank known installation directories. It cannot add an arbitrary
  // project bin directory to the list of commands eligible to receive a key.
  const known = roots(home, system)
  const directories = new Set([...path.split(delimiter).filter((dir) => known.has(dir)), ...known])
  function executable(name, versions = []) {
    const nodeDirs = [...system, ...known, ...versions]
    for (const dir of [...directories, ...versions]) {
      try {
        return command(join(dir, name), nodeDirs)
      } catch {
        // Missing, broken link or inaccessible. Check the next candidate.
      }
    }
    return null
  }
  return async () => {
    const codex = executable('codex'),
      claude = executable('claude')
    if (codex && claude) return { codex, claude }
    const versions = await nodeBins(home)
    if (!versions.length) return { codex, claude }
    return {
      codex: codex ?? executable('codex', versions),
      claude: claude ?? executable('claude', versions),
    }
  }
}
