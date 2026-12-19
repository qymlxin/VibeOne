import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isInside, rehearse, workspacePaths } from './workspace.ts'
import { validateOptions, type WorkerOptions } from './worker.ts'

export class SettingsError extends Error {}

// These messages must remain independent of values, mounted paths, Git output and API keys.
export async function checkWorker(env: NodeJS.ProcessEnv): Promise<WorkerOptions> {
  const sources: string[] = []
  function read(name: string, secret = false) {
    const file = env[name + '_FILE']
    if (file && env[name]) throw new SettingsError('Choose one source for ' + name + '.')
    let value = env[name]?.trim() ?? ''
    if (file) {
      try {
        const path = realpathSync(file)
        const stat = statSync(path)
        if (!stat.isFile() || stat.size > 16384) throw Error()
        value = readFileSync(path, 'utf8').trim()
        if (!value) throw Error()
        if (secret) sources.push(path)
      } catch {
        throw new SettingsError('Check the file for ' + name + '.')
      }
    }
    if (secret && value && !/^[!-~]+$/.test(value))
      throw new SettingsError('Check credential format for ' + name + '.')
    return value
  }
  const share = read('VIBEONE_SHARE_DIFF')
  if (!['', '0', '1'].includes(share)) throw new SettingsError('Use 0 or 1 for VIBEONE_SHARE_DIFF.')
  const options: WorkerOptions = {
    url: read('VIBEONE_ORIGIN'),
    project: read('VIBEONE_PROJECT'),
    token: read('VIBEONE_RUNNER_TOKEN', true),
    repo: read('VIBEONE_REPOSITORY'),
    root: read('VIBEONE_CHECKOUTS'),
    keys: { codex: read('OPENAI_API_KEY', true), claude: read('ANTHROPIC_API_KEY', true) },
    shareDiff: share === '1',
  }
  const values = [options.token, ...Object.values(options.keys)].filter(Boolean)
  if (new Set(values).size !== values.length)
    throw new SettingsError('Use distinct runner and SDK credentials.')
  try {
    validateOptions(options)
  } catch {
    throw new SettingsError(
      'Check the service origin, project, paths, runner token and at least one SDK key.',
    )
  }

  const { repo, parent } = await workspacePaths(options.repo, options.root).catch(() => {
    throw new SettingsError('Check the source directory and use a separate checkout root.')
  })
  if (sources.some((file) => isInside(repo, file) || isInside(parent, file)))
    throw new SettingsError('Mount credentials outside the repository and checkouts.')
  try {
    await rehearse(repo, parent, options.project)
  } catch {
    throw new SettingsError(
      'Local checkout failed. Check Git, a committed HEAD, free space and directory permissions.',
    )
  }
  return { ...options, repo, root: parent }
}
