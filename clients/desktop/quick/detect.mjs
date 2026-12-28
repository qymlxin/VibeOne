import { constants } from 'node:fs'
import { access, opendir, realpath, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

const standard = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
const local = [
  '.local/bin',
  '.node/node_global/bin',
  '.volta/bin',
  '.npm-global/bin',
  '.bun/bin',
  'bin',
  'Library/pnpm',
  '.local/share/pnpm',
  '.asdf/shims',
  '.local/share/mise/shims',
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

// Finder launches need not have the user's shell PATH. Check two exact names,
// including normal installer links. Never run anything or use detected paths
// to select an SDK runtime. A match says nothing about login.
export function detector(home, path = '', system = standard) {
  const directories = new Set([
    ...local.map((dir) => join(home, dir)),
    ...system,
    ...path.split(delimiter).filter((dir) => isAbsolute(dir) && !dir.includes('\0')),
  ])
  async function executable(name, paths = directories) {
    for (const dir of paths) {
      const file = join(dir, name)
      try {
        if (!(await stat(file)).isFile()) continue
        await access(file, constants.X_OK)
        return true
      } catch {
        // Missing, broken link or inaccessible. Check the next candidate.
      }
    }
    return false
  }
  return async () => {
    const [codex, claude] = await Promise.all([executable('codex'), executable('claude')])
    if (codex && claude) return { codex, claude }
    const node = await nodeBins(home)
    return {
      codex: codex || (await executable('codex', node)),
      claude: claude || (await executable('claude', node)),
    }
  }
}
