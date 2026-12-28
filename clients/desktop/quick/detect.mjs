import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

const standard = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
const local = ['.local/bin', '.node/node_global/bin', '.volta/bin', '.npm-global/bin', '.bun/bin']

// Finder launches need not have the user's shell PATH. Check two exact names,
// including normal installer links. Do not enumerate directories, run anything
// or let these paths select an SDK runtime. A match says nothing about login.
export function detector(home, path = '', system = standard) {
  const directories = new Set([
    ...local.map((dir) => join(home, dir)),
    ...system,
    ...path.split(delimiter).filter((dir) => isAbsolute(dir) && !dir.includes('\0')),
  ])
  async function executable(name) {
    for (const dir of directories) {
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
    return { codex, claude }
  }
}
