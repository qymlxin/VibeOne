import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  credentialFiles,
  memberRef,
  serviceRefs,
  setupTemplate,
} from '../../packages/contracts/setup.ts'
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
export function planInstance(raw: unknown) {
  const result = setupTemplate.safeParse(raw)
  if (!result.success) {
    const fields = result.error.issues.slice(0, 6).map((i) => i.path.join('.') || 'template')
    throw Error('Invalid setup template fields: ' + fields.join(', '))
  }
  const template = result.data
  const { project, name, members, separateReviews, requirePrototype, services } = template
  const { stage, github } = services
  const settings = {
    users: members.map(({ id }) => ({ id, key: memberRef(id) })),
    projects: [
      {
        id: project,
        name,
        separateReviews,
        requirePrototype,
        members: members.map(({ id, name, role }) => ({ id, name, roles: [role] })),
        intakeKey: services.intake ? serviceRefs.intake : undefined,
        runnerKey: services.runner ? serviceRefs.runner : undefined,
        alertKey: services.alerts ? serviceRefs.alerts : undefined,
        metricsKey: services.metrics ? serviceRefs.metrics : undefined,
        github: github ? { repository: github, secret: serviceRefs.github } : undefined,
        resources: stage
          ? [
              {
                type: 'http',
                id: 'stage-ready',
                name: '预发服务健康状态',
                url: stage,
                environment: 'stage',
                owner:
                  members.find((m) => m.role === 'operator')?.id ??
                  members.find((m) => m.role === 'admin')!.id,
              },
            ]
          : [],
        environments: stage
          ? [
              {
                id: 'stage',
                name: '预发环境',
                production: false,
                delivery: 'manual',
                checks: ['stage-ready'],
              },
            ]
          : [],
        subscriptions: [],
      },
    ],
  }
  const names = credentialFiles(template)
  // Shape-only preview. No secret generation, filesystem changes or external access.
  loadConfig(settings, (ref) => {
    if (!names.includes(ref)) throw Error('Unexpected credential reference')
    return 'preview-only-no-credential-material/' + ref
  })
  return { settings, credentialFiles: names }
}

export function initialize(options: Initialize) {
  return initializeFromTemplate(options.directory, {
    format: 'io.vibeone.setup.v1',
    project: options.project,
    name: options.name,
    requirePrototype: !!options.prototype,
    separateReviews: false,
    members: [{ id: 'owner', name: options.owner, role: 'admin' }],
    services: {
      runner: !!options.runner,
      intake: !!options.intake,
      alerts: !!options.alerts,
      metrics: !!options.metrics,
    },
  })
}

export function initializeFromTemplate(directory: string, raw: unknown) {
  const paths = files(directory)
  const { settings, credentialFiles: names } = planInstance(raw)
  const keys = Object.fromEntries(names.map((ref) => [ref, randomBytes(32).toString('base64url')]))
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
      runnerPolicy: p.runnerPolicy,
      quality: !!p.quality,
      requireRunnerTree: !!p.quality?.requireRunnerTree,
      cloudEvents: !!p.intakeKey,
      gitHub: !!p.github,
      gitLab: !!p.gitlab,
      jira: !!p.jira,
      feishu: !!p.feishu,
      dingtalk: !!p.dingtalk,
      wecom: !!p.wecom,
      bot: p.bot?.provider ?? 'off',
      alerts: !!p.alertKey,
      metrics: !!p.metricsKey,
      audit: !!p.auditKey,
      resources: p.resources.length,
      environments: p.environments.length,
      production: p.environments.filter((e) => e.production).length,
      subscriptions: p.subscriptions.length,
    })),
  }
}
