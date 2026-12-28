import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { Engine } from '../packages/contracts/model.ts'

export type Trial = { engine: Engine; billed: boolean; source: string; sdk: string }
const providers = {
  codex: { source: 'VIBEONE_TRIAL_CODEX_KEY_FILE', sdk: '@openai/codex-sdk' },
  claude: { source: 'VIBEONE_TRIAL_CLAUDE_KEY_FILE', sdk: '@anthropic-ai/claude-agent-sdk' },
} as const
export function selectTrial(args: readonly string[]): Trial {
  const [engineFlag, engine, accept, billing] = args
  if (
    engineFlag !== '--engine' ||
    (engine !== 'codex' && engine !== 'claude') ||
    !(
      args.length === 2 ||
      (args.length === 4 && accept === '--accept-billing' && billing === engine)
    )
  )
    throw Error('Select exactly one engine. Explicit billing acceptance must match it.')
  return { engine, billed: args.length === 4, ...providers[engine] }
}

// Dedicated one-off credential. No default machine credential, SDK config, account or command-line token.
export function trialKey(trial: Trial, env: NodeJS.ProcessEnv) {
  if (!trial.billed) return
  const source = providers[trial.engine].source
  const path = env[source]
  const other = providers[trial.engine === 'codex' ? 'claude' : 'codex'].source
  if (
    !path ||
    !isAbsolute(path) ||
    env[other] ||
    env[source.slice(0, -5)] ||
    env[other.slice(0, -5)]
  )
    throw Error('Choose one dedicated credential file.')
  try {
    const before = lstatSync(path, { bigint: true })
    if (
      !before.isFile() ||
      before.nlink !== 1n ||
      before.size < 1n ||
      before.size > 16384n ||
      (process.platform !== 'win32' &&
        ((before.mode & 0o077n) !== 0n || before.uid !== BigInt(process.getuid!())))
    )
      throw Error()
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const same = () => {
        const info = fstatSync(fd, { bigint: true })
        if (
          !info.isFile() ||
          info.ino !== before.ino ||
          info.dev !== before.dev ||
          info.ctimeNs !== before.ctimeNs ||
          info.nlink !== 1n ||
          info.size !== before.size
        )
          throw Error()
      }
      same()
      const bytes = Buffer.alloc(Number(before.size) + 1)
      let used = 0
      while (used < bytes.length) {
        const n = readSync(fd, bytes, used, bytes.length - used, null)
        if (!n) break
        used += n
      }
      if (used !== Number(before.size)) throw Error()
      const key = bytes.toString('utf8', 0, used).replace(/\r?\n$/, '')
      same()
      if (!/^[!-~]+$/.test(key)) throw Error()
      return key
    } finally {
      closeSync(fd)
    }
  } catch {
    throw Error('Check the private trial credential file.')
  }
}
