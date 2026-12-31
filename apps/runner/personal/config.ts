import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { verifyExecutables } from '../../../clients/desktop/quick/detect.mjs'
import { directoryId, sessionRoots, within } from '../chat/session-roots.ts'
import { checkWorkspace, prohibitedDirectory, type PersonalSettings } from '../chat/settings.ts'

// Filesystem identity comes from the native confirmation, never from a job.
// A missing scope is the only read-only launch format. A bare edit flag fails.
const directoryIdentity = z.string().regex(/^[0-9]{1,20}:[0-9]{1,20}$/)
const start = z.strictObject({
  type: z.literal('start'),
  project: z.string().regex(/^(VO|P[0-9a-f]{32})$/),
  worker: z.string().regex(/^[0-9a-f]{64}$/),
  workspace: z.string(),
  state: z.string(),
  codex: z.boolean(),
  executables: z.unknown(),
  writeScope: z.strictObject({ root: directoryIdentity, git: directoryIdentity }).optional(),
  claudeKey: z
    .string()
    .min(32)
    .max(4096)
    .regex(/^sk-ant-api[0-9]+-[\x21-\x7e]+$/)
    .optional(),
})

export class LaunchError extends Error {
  readonly reason: 'workspace' | 'sdk' | 'offline' | 'invalid'
  constructor(reason: LaunchError['reason']) {
    super(reason)
    this.reason = reason
  }
}

function requirePath(valid: boolean): asserts valid {
  if (!valid) throw new LaunchError('workspace')
}

function canonical(path: string) {
  return (
    isAbsolute(path) &&
    path === resolve(path) &&
    !/[\p{Cc}\p{Cf}]/u.test(path) &&
    realpathSync(path) === path
  )
}

function privateDirectory(path: string) {
  const stat = lstatSync(path)
  requirePath(!!process.getuid && stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o700)
  return directoryId(path)
}

function checkedPaths(input: z.infer<typeof start>, home: string) {
  const { workspace, state, project, codex, writeScope } = input
  const data = join(home, 'VibeOne-personal-v1')
  const initial = join(data, 'quick-projects', project)
  requirePath(canonical(home) && home !== '/' && state === join(data, 'quick-state'))
  requirePath(!prohibitedDirectory(workspace, home) && !within(workspace, data))
  requirePath(!within(data, workspace) || workspace === initial)
  requirePath(!within(join(home, 'VibeOne-local-v1'), workspace))
  requirePath(canonical(workspace) && canonical(state))
  const dataIdentity = privateDirectory(data)
  const stateIdentity = privateDirectory(state)
  const homeIdentity = directoryId(home)
  const git = join(workspace, '.git')
  const repo = codex || writeScope ? directoryId(git) : undefined
  const verifyCheckout = () => {
    if (repo) requirePath(directoryId(git) === repo)
    if (writeScope) {
      requirePath(
        !within(data, workspace) &&
          directoryId(workspace) === writeScope.root &&
          writeScope.git === repo,
      )
    }
  }
  verifyCheckout()
  const roots = sessionRoots(workspace, state, undefined, checkWorkspace)
  verifyCheckout()

  const selection = { home, workspace, codex, claude: !!input.claudeKey }
  const snapshot = structuredClone(input.executables)
  function verifyCommands() {
    try {
      verifyExecutables(snapshot, selection)
      return snapshot
    } catch {
      throw new LaunchError('sdk')
    }
  }
  const commands = verifyCommands()
  const personal: PersonalSettings['personal'] = {
    home,
    codex,
    command(engine) {
      const cli = commands[engine]
      if (!cli) throw new LaunchError('sdk')
      return {
        path: cli.target,
        nodeBin: cli.node && dirname(cli.node.path),
      }
    },
  }

  function selectRoot(id: string) {
    const selected = roots(id)
    return {
      ...selected,
      verify() {
        selected.verify()
        requirePath(
          privateDirectory(data) === dataIdentity && privateDirectory(state) === stateIdentity,
        )
        requirePath(directoryId(home) === homeIdentity)
        verifyCheckout()
        verifyCommands()
      },
    }
  }
  return { workspace, state, stateIdentity, selectRoot, personal }
}

// Only the private launch message can supply an engine selection. Never copy
// environment variables, browser data or account configuration into this object.
export function personalSettings(message: unknown, home: string | undefined): PersonalSettings {
  const parsed = start.safeParse(message)
  if (
    !parsed.success ||
    (!parsed.data.codex && !parsed.data.claudeKey) ||
    parsed.data.claudeKey === parsed.data.worker
  )
    throw new LaunchError('invalid')
  const input = parsed.data
  try {
    requirePath(!!home)
    return {
      ...checkedPaths(input, home),
      project: input.project,
      origin: 'http://127.0.0.1:4331',
      instance: 'personal-desktop',
      keys: input.claudeKey ? { claude: input.claudeKey } : {},
      nodeKey: input.worker,
      edit: !!input.writeScope,
      interactive: !!input.writeScope && !!input.claudeKey,
    }
  } catch (error) {
    if (error instanceof LaunchError) throw error
    throw new LaunchError('workspace')
  }
}
