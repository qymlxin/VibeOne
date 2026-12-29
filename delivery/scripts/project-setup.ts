import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { projectTemplate } from '../packages/contracts/project-setup.ts'
import { configuration, digest, loadConfig } from '../apps/server/config.ts'
import { planInstance } from '../apps/server/instance.ts'
import {
  folder,
  flushDir,
  hashObject,
  freshReference,
  instanceData,
  secretValue,
  writeFresh,
  replaceConfig,
  withOfflineInstance,
  jsonFile,
} from './instance-files.ts'

function checkHistory(data: string, project: string, people: string[]) {
  const file = join(data, 'delivery.sqlite')
  if (!existsSync(file)) return
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;PRAGMA busy_timeout=3000')
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
    if (!tables.some((t) => t.name === 'project_members'))
      throw Error('Upgrade and check the workspace before adding projects')
    for (const row of tables) {
      if (typeof row.name !== 'string' || !/^[a-z_][a-z0-9_]*$/i.test(row.name))
        throw Error('Unexpected instance schema')
      if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='project'").get(row.name))
        continue
      if (db.prepare('SELECT 1 FROM "' + row.name + '" WHERE project=? LIMIT 1').get(project))
        throw Error('Project code has stored history and cannot be reused')
    }
    const local = db.prepare('SELECT 1 FROM project_members WHERE id=?')
    for (const id of people)
      if (local.get(id)) throw Error('Project invitation identities cannot be shared: ' + id)
  } finally {
    db.close()
  }
}
function prepare(directory: string, file: string) {
  const { paths, settings, original } = instanceData(directory)
  const parsed = projectTemplate.safeParse(jsonFile(file, 65536))
  if (!parsed.success) throw Error('Invalid project template or reuse selection')
  const { template, reuse } = parsed.data
  const { project, members } = template
  if (settings.projects.some((p) => p.id === project)) throw Error('Project already exists')
  checkHistory(
    paths.data,
    project,
    members.map((m) => m.id),
  )
  const secrets = (key: string) => secretValue(paths.secrets, key)
  loadConfig(settings, secrets)
  const users = [...settings.users]
  const generated: string[] = []
  function ref(suffix: string) {
    const name = freshReference(paths.secrets, 'VO_' + project + '_' + suffix)
    generated.push(name)
    return name
  }
  const grants = members.map((m) => {
    const prior = users.find((u) => u.id === m.id)
    if (reuse.includes(m.id)) {
      if (!prior) throw Error('Cannot reuse unknown company identity: ' + m.id)
      return { ...m, source: prior.subject ? 'sso' : 'existing' }
    }
    if (prior)
      throw Error(
        'Account already exists, mark it for reuse only after verifying its identity: ' + m.id,
      )
    const key = ref('USER_' + m.id.toUpperCase())
    users.push({ id: m.id, key })
    return { ...m, source: 'new', key }
  })
  const plan = planInstance(template)
  const target = configuration.shape.projects.element.parse(plan.settings.projects[0])
  if (target.runnerKey) target.runnerKey = ref('RUNNER')
  if (target.intakeKey) target.intakeKey = ref('INTAKE')
  if (target.metricsKey) target.metricsKey = ref('METRICS')
  if (target.alertKey) target.alertKey = ref('ALERTS')
  if (target.github) target.github.secret = ref('GITHUB')
  const candidate = configuration.safeParse({
    ...settings,
    users,
    projects: [...settings.projects, target],
  })
  if (!candidate.success) throw Error('Invalid company project settings')
  const next = candidate.data
  loadConfig(next, (key) =>
    generated.includes(key) ? 'only-for-project-plan-validation/' + key : secrets(key),
  )
  const content = JSON.stringify(next, null, 2) + '\n'
  if (Buffer.byteLength(content) > 8 * 1024 * 1024) throw Error('Configuration exceeds 8 MiB')
  const summary = {
    project,
    name: template.name,
    grants,
    services: template.services,
    requirePrototype: template.requirePrototype,
    separateReviews: template.separateReviews,
    generated,
  }
  const before = digest(original),
    after = digest(content)
  const approval = hashObject({ action: 'add-project', before, after, summary })
  return { review: { ...summary, approval }, paths, content, original, before, after, next }
}
export const reviewProject = (directory: string, file: string) => prepare(directory, file).review
export function createProject(directory: string, file: string, confirm: string) {
  return withOfflineInstance(directory, () => {
    const { review, paths, content, original, before, after, next } = prepare(directory, file)
    if (!confirm || review.approval !== confirm)
      throw Error('Approval mismatch, review the current instance and grants')
    const fresh = new Map(
      review.generated.map((key) => [key, randomBytes(32).toString('base64url')]),
    )
    loadConfig(next, (key) => fresh.get(key) ?? secretValue(paths.secrets, key))
    const audit = {
      format: 'io.vibeone.project-addition.v1',
      at: new Date().toISOString(),
      before,
      after,
      review,
    }
    const history = hashObject(audit)
    const home = folder(join(paths.dir, 'project-history'), true)
    writeFresh(join(home, history + '.json'), JSON.stringify(audit, null, 2) + '\n')
    flushDir(home)
    for (const [key, value] of fresh) writeFresh(join(paths.secrets, key), value + '\n')
    flushDir(paths.secrets)
    replaceConfig(paths.config, original, content)
    return {
      project: review.project,
      history,
      revision: after,
      generated: review.generated,
      restartRequired: true,
    }
  })
}
