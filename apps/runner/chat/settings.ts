import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import type { Claim, Engine, Problem } from './host.ts'
import { directoryId, pinRoot, privateFile, sessionRoots, within } from './session-roots.ts'

export class Failure extends Error {
  readonly code: Problem
  constructor(code: Problem) {
    super(code)
    this.code = code
  }
}

type CommonSettings = {
  origin: string
  project: string
  instance: string
  nodeKey: string
  state: string
  workspace: string
  selectRoot: ReturnType<typeof sessionRoots>
  stateIdentity: string
}

export type Settings = CommonSettings & {
  personal?: never
  edit: boolean
  interactive: boolean
  keys: Partial<Record<Engine, string>>
}

export type InstalledCommand = { path: string; nodeBin?: string; verify(): void }

// The desktop builds this separate variant through its private launch channel.
// Environment variables and Host jobs cannot select local authentication.
export type PersonalSettings = CommonSettings & {
  origin: 'http://127.0.0.1:4331'
  instance: 'personal-desktop'
  personal: {
    home: string
    codex: boolean
    command(engine: Engine): Omit<InstalledCommand, 'verify'>
  }
  edit: boolean
  interactive: boolean
  keys: { claude?: string; codex?: never }
}
export type RunnerSettings = Settings | PersonalSettings

export function enginesFor(config: RunnerSettings): Engine[] {
  const engines: Engine[] = []
  if (config.personal ? config.personal.codex : config.keys.codex) engines.push('codex')
  if (config.keys.claude) engines.push('claude')
  return engines
}

const sensitive =
  /^(?:\.env.*|\.claude|\.codex|\.ssh|\.aws|\.kube|\.npmrc|\.netrc|\.pypirc|\.mcp\.json|id_rsa|id_ed25519|credentials(?:\.json)?|.*\.(?:pem|key|p12|pfx|jks))$/i

export function prohibitedDirectory(path: string, home: string) {
  return (
    path === parse(path).root ||
    path === home ||
    path.split(sep).some((part) => sensitive.test(part) || part.toLowerCase() === '.git')
  )
}

// Reject links before the SDK can traverse them. Use an isolated account and
// a reviewed tree. This check cannot confine arbitrary programs on a host.
export function checkWorkspace(dir: string) {
  if (realpathSync(dir) !== dir) throw new Failure('offline')
  const pending = [dir]
  while (pending.length) {
    const current = pending.pop()!
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (sensitive.test(entry.name)) throw new Failure('offline')
      if (entry.isDirectory()) {
        if (entry.name !== '.git') pending.push(path)
      } else if (!entry.isFile() || entry.name === '.git' || lstatSync(path).nlink !== 1)
        throw new Failure('offline')
    }
  }
}

export function allowedPath(workspace: string, value: unknown) {
  if (typeof value !== 'string' || !value || value.includes('\0')) return false
  const path = resolve(workspace, value)
  if (!within(workspace, path)) return false
  let current = workspace
  for (const name of relative(workspace, path).split(sep)) {
    if (sensitive.test(name) || name.toLowerCase() === '.git') return false
    current = join(current, name)
    try {
      const stat = lstatSync(current)
      if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) return false
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false
    }
  }
  return true
}

function privateDir(path: string) {
  const stat = lstatSync(path)
  if (
    !stat.isDirectory() ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  )
    throw new Failure('offline')
  return realpathSync(path)
}

// Keep static checks independent of filesystem access and state initialization.
function inspectInputs(env: NodeJS.ProcessEnv, target: URL | null) {
  const origin = env.CHAT_ORIGIN ?? ''
  const project = env.CHAT_PROJECT ?? '',
    instance = env.CHAT_INSTANCE ?? '',
    nodeKey = env.CHAT_NODE ?? ''
  const secure =
    target !== null &&
    (target.protocol === 'https:' ||
      (target.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)))
  const token = /^[\x21-\x7e]{32,4096}$/
  const keys: Settings['keys'] = {}
  if (env.OPENAI_API_KEY) keys.codex = env.OPENAI_API_KEY
  if (env.ANTHROPIC_API_KEY) keys.claude = env.ANTHROPIC_API_KEY
  const secrets = [nodeKey, ...Object.values(keys)]
  const work = env.CHAT_WORKSPACE ?? '',
    storage = env.CHAT_STATE ?? '',
    routing = env.CHAT_SESSION_ROOTS
  const checks = {
    origin: secure && target.origin === origin,
    project: /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(project),
    instance: /^[A-Za-z0-9_-]{1,64}$/.test(instance),
    credentials:
      secrets.length >= 2 &&
      secrets.every((k) => token.test(k)) &&
      new Set(secrets).size === secrets.length,
    flags:
      ['0', '1'].includes(env.CHAT_INTERACTIVE ?? '0') && ['0', '1'].includes(env.CHAT_EDIT ?? '0'),
    paths:
      isAbsolute(work) &&
      isAbsolute(storage) &&
      (routing === undefined || (isAbsolute(routing) && routing === resolve(routing))),
  }
  return { origin, project, instance, nodeKey, keys, work, storage, checks }
}

// Return only booleans. Invalid URLs must not hide the other diagnostic results.
export function settingsChecks(env: NodeJS.ProcessEnv) {
  return inspectInputs(env, URL.parse(env.CHAT_ORIGIN ?? '')).checks
}

export function settings(env: NodeJS.ProcessEnv): Settings {
  const { origin, project, instance, nodeKey, keys, work, storage, checks } = inspectInputs(
    env,
    new URL(env.CHAT_ORIGIN ?? ''),
  )
  if (!Object.values(checks).every(Boolean) || !lstatSync(work).isDirectory())
    throw new Failure('offline')
  const workspace = realpathSync(work)
  const location = join(realpathSync(dirname(storage)), parse(storage).base)
  if (prohibitedDirectory(location, homedir())) throw new Failure('offline')
  let selectRoot: Settings['selectRoot']
  try {
    selectRoot = sessionRoots(workspace, location, env.CHAT_SESSION_ROOTS, (path) => {
      if (prohibitedDirectory(path, homedir())) throw new Failure('offline')
      checkWorkspace(path)
    })
  } catch {
    throw new Failure('offline')
  }
  try {
    mkdirSync(location, { mode: 0o700 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const state = privateDir(location)
  return {
    origin,
    project,
    instance,
    nodeKey,
    workspace,
    selectRoot,
    state,
    stateIdentity: directoryId(state),
    keys,
    edit: env.CHAT_EDIT === '1',
    interactive: env.CHAT_INTERACTIVE === '1',
  }
}

// A binding is node-owned metadata. Never parse SDK session files. A reset starts
// a fresh private home instead of sharing state with the previous conversation.
export function session(settings: RunnerSettings, job: Claim) {
  const { state, origin, project, instance } = settings
  const root = settings.selectRoot(job.sessionId)
  const workspace = root.path
  function verifyStorage() {
    try {
      if (privateDir(state) !== state || directoryId(state) !== settings.stateIdentity)
        throw new Failure('offline')
      root.verify()
    } catch {
      throw new Failure('offline')
    }
  }
  verifyStorage()
  const prefix = [
    origin,
    project,
    instance,
    workspace,
    settings.edit,
    job.sessionId,
    job.agentId,
    job.engine,
    // Never let a manual node adopt an SDK binding created for the desktop.
    ...(settings.personal ? ['personal', settings.personal.home] : []),
  ]
  const index = (id: string) =>
    join(
      state,
      createHash('sha256')
        .update(JSON.stringify([...prefix, id]))
        .digest('hex'),
    )
  let context = job.context
  let existing: string | undefined
  if (context !== undefined) {
    try {
      const local = privateFile(index(context), 64).text
      if (!/^sdk-[a-zA-Z0-9]{6}$/.test(local)) throw new Failure('context_error')
      existing = privateDir(join(state, local))
    } catch {
      throw new Failure('context_error')
    }
  }
  // A failed legacy resume must not pin the wrong directory.
  let verifyPin: () => void
  try {
    verifyPin = pinRoot(
      state,
      [origin, project, instance, job.sessionId.toLowerCase()],
      root.fingerprint,
    )
  } catch {
    throw new Failure('context_error')
  }
  let home: string
  try {
    home = existing ?? mkdtempSync(join(state, 'sdk-'))
  } catch {
    throw new Failure('offline')
  }
  const verify = () => {
    verifyStorage()
    try {
      verifyPin()
    } catch {
      throw new Failure('context_error')
    }
  }
  return {
    home,
    workspace,
    verify,
    bind(id: string) {
      verify()
      if (
        typeof id !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,1023}$/.test(id) ||
        (context !== undefined && id !== context)
      )
        throw new Failure('context_error')
      if (context === undefined) {
        try {
          writeFileSync(index(id), parse(home).base, { mode: 0o600, flag: 'wx' })
        } catch {
          throw new Failure('context_error')
        }
        context = id
      }
      return id
    },
  }
}

export function runtimePath(nodeBin?: string) {
  return [nodeBin ?? '', dirname(process.execPath), '/usr/bin', '/bin']
    .filter(isAbsolute)
    .join(delimiter)
}

export function environment(home: string, nodeBin?: string) {
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    PATH: runtimePath(nodeBin),
    LANG: 'en_US.UTF-8',
  }
  if (process.platform === 'win32' && process.env.SystemRoot)
    env.SystemRoot = process.env.SystemRoot
  return env
}
