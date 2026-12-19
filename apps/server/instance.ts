import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { loadConfig, type Config } from './config.ts'

export interface Initialize {
  directory: string
  project: string
  name: string
  owner: string
  intake?: boolean
  alerts?: boolean
  metrics?: boolean
  runner?: boolean
  prototype?: boolean
}

export function files(directory: string) {
  const dir = resolve(directory)
  return {
    dir,
    config: join(dir, 'project.json'),
    data: join(dir, 'data'),
    secrets: join(dir, 'secrets'),
  }
}
export function fromFile(file: string, mount?: string): Config {
  const source = readFileSync(file, 'utf8')
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch {
    throw Error('Invalid JSON in project configuration')
  }
  if (!mount) return loadConfig(data)
  return loadConfig(data, (name) => {
    try {
      const value = readFileSync(join(mount, name), 'utf8').trim()
      if (!value) throw Error()
      return value
    } catch {
      throw Error('Missing or invalid mounted secret ' + name)
    }
  })
}
export function initialize(options: Initialize) {
  const paths = files(options.directory)
  const keys: Record<string, string> = {}
  function generate(name: string) {
    keys[name] = randomBytes(32).toString('base64url')
    return name
  }
  const settings = {
    users: [{ id: 'owner', key: generate('VIBEONE_OWNER_KEY') }],
    projects: [
      {
        id: options.project,
        name: options.name,
        requirePrototype: options.prototype || undefined,
        members: [{ id: 'owner', name: options.owner, roles: ['admin'] }],
        intakeKey: options.intake ? generate('VIBEONE_INTAKE_KEY') : undefined,
        alertKey: options.alerts ? generate('VIBEONE_ALERT_KEY') : undefined,
        metricsKey: options.metrics ? generate('VIBEONE_METRICS_KEY') : undefined,
        runnerKey: options.runner ? generate('VIBEONE_RUNNER_TOKEN') : undefined,
        resources: [],
        environments: [],
        subscriptions: [],
      },
    ],
  }
  loadConfig(settings, (name) => keys[name]!)
  mkdirSync(dirname(paths.dir), { recursive: true, mode: 0o700 })
  mkdirSync(paths.dir, { mode: 0o700 })
  mkdirSync(paths.data, { mode: 0o700 })
  mkdirSync(paths.secrets, { mode: 0o700 })
  for (const [key, value] of Object.entries(keys))
    writeFileSync(join(paths.secrets, key), value + '\n', { mode: 0o600, flag: 'wx' })
  writeFileSync(paths.config, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  writeFileSync(join(paths.dir, '.gitignore'), '*\n', { mode: 0o600, flag: 'wx' })
  return paths
}
export function inventory(config: Config) {
  return {
    accounts: config.users.length,
    oidc: !!config.oidc,
    projects: config.projects.map((p) => ({
      id: p.id,
      members: p.members.length,
      separateReviews: p.separateReviews,
      requirePrototype: p.requirePrototype,
      runner: !!p.runnerKey,
      quality: !!p.quality,
      cloudEvents: !!p.intakeKey,
      gitHub: !!p.github,
      gitLab: !!p.gitlab,
      feishu: !!p.feishu,
      dingtalk: !!p.dingtalk,
      bot: p.bot?.provider ?? 'off',
      alerts: !!p.alertKey,
      metrics: !!p.metricsKey,
      resources: p.resources.length,
      environments: p.environments.length,
      production: p.environments.filter((e) => e.production).length,
      subscriptions: p.subscriptions.length,
    })),
  }
}
