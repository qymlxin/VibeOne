import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import {
  configuration,
  digest,
  loadConfig,
  projectKey,
  type Project,
} from '../apps/server/config.ts'
import { files } from '../apps/server/instance.ts'
import { objectRoute } from '../packages/contracts/kube-objects.ts'
import { gitlabGraphql } from '../packages/contracts/gitlab-replies.ts'
import { normalizePlan, type Credential } from '../packages/contracts/connections.ts'
import {
  flushDir,
  folder,
  freshReference,
  hashObject,
  instanceData,
  jsonFile,
  replaceConfig,
  secretValue,
  withOfflineInstance,
  writeFresh,
  type Settings,
} from './instance-files.ts'

type Change = { kind: string; key: string; action: string }
type Request = { from: string } | { revision: string }
const revision = z.string().regex(/^[0-9a-f]{64}$/)
const record = z.strictObject({
  format: z.literal('io.vibeone.activation.v1'),
  at: z.iso.datetime(),
  action: z.enum(['apply', 'rollback']),
  project: projectKey,
  original: configuration.shape.projects.element,
  before: revision,
  after: revision,
  approval: revision,
  changes: z.array(z.strictObject({ key: z.string(), kind: z.string(), action: z.string() })),
  restored: revision.optional(),
})
function historyDir(directory: string) {
  return join(files(directory).dir, 'connection-history')
}
function snapshot(directory: string, id: string) {
  if (!revision.safeParse(id).success) throw Error('Invalid history ID')
  const file = join(folder(historyDir(directory)), id + '.json')
  const raw = jsonFile(file, 8 * 1024 * 1024)
  if (hashObject(raw) !== id) throw Error('Configuration history integrity check failed')
  const row = record.safeParse(raw)
  if (
    !row.success ||
    row.data.original.id !== row.data.project ||
    connectionInventory(row.data.original).revision !== row.data.before
  )
    throw Error('Invalid configuration history')
  return row.data
}
export function history(directory: string) {
  const { settings } = instanceData(directory)
  const root = historyDir(directory)
  if (!existsSync(root)) return []
  return readdirSync(folder(root))
    .filter((f) => /^[a-f0-9]{64}\.json$/.test(f))
    .map((file) => {
      const id = file.slice(0, -5),
        row = snapshot(directory, id)
      const current = settings.projects.find((p) => p.id === row.project)
      return {
        id,
        project: row.project,
        at: row.at,
        action: row.action,
        changes: row.changes,
        restored: row.restored,
        matchesCurrent: !!current && connectionInventory(current).revision === row.after,
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}
function blockActive(data: string, current: Project, changes: Change[]) {
  const project = current.id
  const dbFile = join(data, 'delivery.sqlite')
  if (!existsSync(dbFile)) return []
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;PRAGMA busy_timeout=3000')
    const issues: string[] = []
    if (
      changes.some((c) => ['runner', 'security', 'quality'].includes(c.kind)) &&
      db
        .prepare(
          "SELECT 1 FROM records WHERE project=? AND kind='run' AND status IN ('queued','running','cancelling') LIMIT 1",
        )
        .get(project)
    )
      issues.push('Finish active coding runs before changing execution or review policy')
    const relevant = changes.filter(
      (c) =>
        c.key.startsWith('environment/') ||
        c.key.startsWith('resource/') ||
        ['promotion', 'quality', 'security'].includes(c.kind),
    )
    if (relevant.length) {
      const rows = db
        .prepare(
          `SELECT id,json_extract(body,'$.releases[#-1]') AS release,json_extract(body,'$.build.id') AS build FROM records
      WHERE project=? AND kind='requirement' AND status IN ('release','observation') AND json_extract(body,'$.releases[#-1].state') NOT IN ('rolledBack','closed')`,
        )
        .all(project)
      for (const row of rows) {
        const release = JSON.parse(String(row.release))
        if (
          release.state === 'rejected' &&
          !(release.promotion && row.build && row.build === release.build?.id)
        )
          continue
        // Promotion approval binds *every* destination and check in the path.
        const protectedKeys = new Set<string>(['environment/' + release.environment])
        for (const id of release.checks ?? []) protectedKeys.add('resource/' + id)
        if (release.supplement?.resource)
          protectedKeys.add('resource/' + release.supplement.resource)
        for (const env of release.promotion?.path ?? []) {
          protectedKeys.add('environment/' + env)
          const target = current.environments.find((t) => t.id === env)
          for (const id of target?.checks ?? []) protectedKeys.add('resource/' + id)
        }
        if (
          relevant.some(
            (c) =>
              ['promotion', 'quality', 'security'].includes(c.kind) || protectedKeys.has(c.key),
          )
        )
          issues.push(
            'Resolve release ' + String(row.id) + ' before changing active policy or destination',
          )
      }
    }
    for (const c of changes.filter((c) => c.kind === 'subscription' && c.action !== 'add')) {
      if (
        db
          .prepare(
            "SELECT 1 FROM records WHERE project=? AND kind='delivery' AND status IN ('queued','sending') AND json_extract(body,'$.subscription')=? LIMIT 1",
          )
          .get(project, c.key.split('/')[1]!)
      )
        issues.push('Finish pending deliveries for ' + c.key)
    }
    return issues
  } finally {
    db.close()
  }
}
function select(settings: Settings, id: string) {
  const project = settings.projects.find((p) => p.id === id)
  if (!project) throw Error('Unknown project')
  return project
}
function routeList(project: Project, changes: Change[]) {
  const list: { key: string; destination: string }[] = []
  for (const change of changes) {
    if (change.action === 'remove') continue
    const { key } = change,
      [type, id] = key.split('/')
    const add = (destination: string) => list.push({ key, destination })
    const url = (text: string) => {
      const u = new URL(text)
      return u.origin + u.pathname + (u.search ? ' [query hidden]' : '')
    }
    if (type === 'resource') {
      const r = project.resources.find((r) => r.id === id)
      if (r?.type === 'kubeobject') add(r.url + objectRoute(r.target).path)
      else if (r?.type === 'tls') add('TLS ' + r.host + ':443')
      else if (r?.type === 'dns') add('DNS ' + r.record + ' ' + r.host)
      else if (r)
        add(
          'url' in r
            ? url(r.url)
            : r.host + ':' + r.port + (r.type === 'postgres' ? '/' + r.database : ''),
        )
    }
    if (type === 'environment') {
      const e = project.environments.find((e) => e.id === id)
      if (e?.delivery === 'webhook') add(url(e.url))
    }
    if (type === 'subscription') {
      const sub = project.subscriptions.find((s) => s.id === id)
      if (sub) add(url(sub.url))
    }
    if (type === 'bot' && project.bot)
      add(
        project.bot.provider === 'enterprise'
          ? url(project.bot.url)
          : project.bot.provider + '/' + project.bot.model,
      )
    if (type === 'wecom' && project.wecom) add('wss://openws.work.weixin.qq.com')
    if ((type === 'dingtalk' || type === 'feishu') && project[type]) add(project[type].appId)
    if (type === 'github' && project.github) add(project.github.repository)
    if (type === 'gitlab' && project.gitlab) {
      add(url(project.gitlab.projectUrl))
      if (project.gitlab.replies) add(gitlabGraphql(project.gitlab.projectUrl))
    }
    if (type === 'jira' && project.jira) add(project.jira.site + '/' + project.jira.projectKey)
  }
  return list
}
function policy(project: Project, key: string) {
  const [kind, id] = key.split('/')
  switch (kind) {
    case 'dependency':
      return project.dependencies?.find((item) => item.id === id)
    case 'monitor':
      return project.monitors?.find((item) => item.id === id)
    case 'environment': {
      const item = project.environments.find((i) => i.id === id)
      if (item) return { delivery: item.delivery, production: item.production, checks: item.checks }
      break
    }
    case 'resource': {
      const item = project.resources.find((i) => i.id === id)
      if (!item) return
      const base = { type: item.type, environment: item.environment }
      if (item.type === 'http' && item.acceptance)
        return {
          ...base,
          acceptance: item.acceptance.kind,
          ruleDigest: hashObject(item.acceptance),
          resourceRevision: hashObject(item),
        }
      if (item.type === 'node' && item.capacity)
        return { ...base, capacity: item.capacity, resourceRevision: hashObject(item) }
      if (item.type === 'kubeobject') return { ...base, target: item.target }
      if (item.type === 'runtime') return { ...base, target: item.target }
      if (item.type === 'kubernetes')
        return {
          ...base,
          namespace: item.namespace,
          deployment: item.deployment,
          image: item.image,
        }
      if (item.type === 'tls') return { ...base, minDays: item.minDays }
      if (item.type === 'dns')
        return {
          ...base,
          record: item.record,
          expectedCount: item.expected.length,
          expectedDigest: hashObject(item.expected),
        }
      if (item.type === 'search') return { ...base, minimum: item.minimum, scheme: item.scheme }
      if (item.type === 'tempo')
        return {
          ...base,
          tenant: item.tenant,
          windowMinutes: item.windowMinutes,
          maxTraces: item.maxTraces,
          queryDigest: digest(item.query),
        }
      if (item.type === 'prometheus' && item.window) {
        const { metric, labels, ...window } = item.window
        return {
          ...base,
          window,
          operator: item.operator,
          threshold: item.threshold,
          selectorDigest: hashObject({ metric, labels }),
          resourceRevision: hashObject(item),
        }
      }
      if ((item.type === 'prometheus' || item.type === 'loki') && item.query)
        return {
          ...base,
          queryDigest: digest(item.query),
          ...('threshold' in item
            ? { operator: item.operator, threshold: item.threshold }
            : { windowMinutes: item.windowMinutes, maxLines: item.maxLines }),
        }
      return base
    }
    case 'subscription':
      return project.subscriptions.find((i) => i.id === id)?.events
    case 'security':
      return {
        separateReviews: project.separateReviews,
        requirePrototype: project.requirePrototype,
      }
    case 'runner':
      return project.runnerKey
        ? (project.runnerPolicy ?? { engines: ['codex', 'claude'], readOnly: false })
        : undefined
    case 'quality': {
      const item = project.quality
      if (item)
        return {
          source: item.source.split(/[?#]/)[0],
          package: item.package,
          checks: item.required,
          requireRunnerTree: !!item.requireRunnerTree,
          ...(item.merge
            ? {
                merge: {
                  provider: item.merge.provider,
                  projectId: item.merge.projectId,
                  projectUrl: item.merge.projectUrl,
                  branch: item.merge.branch,
                },
              }
            : {}),
        }
      break
    }
    case 'promotion':
      return project.promotionPath
    case 'github':
    case 'gitlab':
    case 'jira': {
      const connection = project[kind]
      if (connection)
        return {
          feedback: !!connection.feedback,
          ...(kind === 'github' && project.github?.replies
            ? {
                replyRepository: project.github.replies.repositoryId,
                replyAuthors: project.github.replies.authors.length,
                inboundReplyDigest: hashObject(project.github.replies),
              }
            : {}),
          ...(kind === 'gitlab' && project.gitlab?.replies
            ? {
                audienceApproved: project.gitlab.replies.audienceApproved,
                replyAuthors: project.gitlab.replies.authors.length,
                inboundReplyDigest: hashObject(project.gitlab.replies),
              }
            : {}),
          ...(kind === 'jira' && project.jira?.feedback
            ? { cloudId: project.jira.feedback.cloudId }
            : {}),
        }
      break
    }
    case 'wecom': {
      const link = project.wecom
      if (link)
        return {
          enterpriseDigest: hashObject(link.corpId),
          botDigest: hashObject(link.botId),
          groups: link.groups.length,
          directUsers: link.directUsers.length,
          allowlistDigest: hashObject([link.groups, link.directUsers]),
          allowMissingCorp: link.allowMissingCorp,
          allowMissingTime: link.allowMissingTime,
          feedback: false,
        }
      break
    }
    case 'feishu':
    case 'dingtalk': {
      const chats = project[kind]?.conversations
      const feedback = project[kind]?.feedback
      if (chats)
        return {
          allowed: chats.length,
          allowlistDigest: hashObject(chats),
          feedback: !!feedback,
          ...(kind === 'feishu' && project.feishu?.replies
            ? {
                inboundChats: project.feishu.replies.conversations.length,
                inboundReplyDigest: hashObject(project.feishu.replies),
              }
            : {}),
          ...(feedback
            ? {
                replyCount: feedback.conversations.length,
                replyDigest: hashObject(feedback.conversations),
              }
            : {}),
          ...(kind === 'dingtalk' && project.dingtalk?.feedback
            ? { robot: project.dingtalk.feedback.robotCode }
            : {}),
        }
      break
    }
  }
}
function resolveChange(directory: string, request: Request) {
  const { paths, settings, original } = instanceData(directory)
  let updated: Project,
    project: Project,
    changes: Change[],
    credentials: Credential[] = [],
    issues: string[] = []
  const action = 'from' in request ? ('apply' as const) : ('rollback' as const)
  let restored: string | undefined
  if ('from' in request) {
    const input = normalizePlan(jsonFile(request.from))
    project = select(settings, input.project)
    const prepared = compileConnections(project, input, (ref) => freshReference(paths.secrets, ref))
    updated = prepared.updated
    credentials = prepared.review.credentials
    issues = prepared.review.issues
    changes = input.changes.map(({ key, action, kind }) => ({ key, action, kind }))
  } else {
    const prior = snapshot(directory, request.revision)
    restored = request.revision
    project = select(settings, prior.project)
    if (connectionInventory(project).revision !== prior.after)
      throw Error('Current project differs from this history entry')
    updated = { ...prior.original, members: project.members }
    changes = prior.changes.map((row) => ({
      ...row,
      action: row.action === 'remove' ? 'add' : row.action === 'add' ? 'remove' : 'replace',
    }))
  }
  const result = {
    ...settings,
    projects: settings.projects.map((p) => (p.id === project.id ? updated : p)),
  }
  const normalized = configuration.safeParse(result)
  if (!normalized.success) throw Error('Configuration shape invalid, verify connector fields')
  const next = normalized.data
  const before = connectionInventory(project).revision,
    after = connectionInventory(select(next, project.id)).revision
  if (before === after) issues.push('No project settings would change')
  issues.push(...blockActive(paths.data, project, changes))
  const missing = credentials
    .filter((c) => c.source === 'operator' && !existsSync(join(paths.secrets, c.name)))
    .map((c) => c.name)
  const approval = hashObject({
    action,
    original: digest(original),
    id: project.id,
    after,
    changes,
    credentials,
    restored,
  })
  const view = {
    action,
    project: project.id,
    changes,
    previousDestinations: routeList(
      project,
      changes.filter((c) => c.action !== 'add').map((c) => ({ ...c, action: 'replace' })),
    ),
    destinations: routeList(updated, changes),
    policies: changes
      .map(({ key }) => ({ key, before: policy(project, key), after: policy(updated, key) }))
      .filter((row) => row.before !== undefined || row.after !== undefined),
    credentials,
    missing,
    issues,
    approval,
  }
  return { view, next, paths, original, project, before, after, restored }
}
export const planChanges = (directory: string, request: Request) =>
  resolveChange(directory, request).view
export function activateChanges(directory: string, request: Request, confirm: string) {
  return withOfflineInstance(directory, () => {
    const { view, next, paths, original, project, before, after, restored } = resolveChange(
      directory,
      request,
    )
    if (!confirm || view.approval !== confirm)
      throw Error('Plan approval mismatch. Review the current plan and use its approval digest')
    if (view.issues.length) throw Error(view.issues.join(' · '))
    if (view.missing.length) throw Error('Provide private files ' + view.missing.join(', '))
    const generated = new Map<string, string>()
    for (const item of view.credentials.filter((c) => c.source === 'generated')) {
      generated.set(
        item.name,
        select(next, view.project).gitlab?.secret === item.name
          ? 'whsec_' + randomBytes(32).toString('base64')
          : randomBytes(32).toString('base64url'),
      )
    }
    loadConfig(next, (name) => generated.get(name) ?? secretValue(paths.secrets, name))
    const row = record.parse({
      format: 'io.vibeone.activation.v1',
      at: new Date().toISOString(),
      action: view.action,
      project: project.id,
      original: project,
      before,
      after,
      approval: view.approval,
      changes: view.changes,
      restored,
    })
    const id = hashObject(row)
    const home = folder(historyDir(directory), true)
    writeFresh(join(home, id + '.json'), JSON.stringify(row, null, 2) + '\n')
    flushDir(home)
    for (const [key, value] of generated) writeFresh(join(paths.secrets, key), value + '\n')
    flushDir(paths.secrets)
    const content = JSON.stringify(next, null, 2) + '\n'
    if (Buffer.byteLength(content) > 8 * 1024 * 1024) throw Error('Configuration exceeds 8 MiB')
    replaceConfig(paths.config, original, content)
    return {
      action: view.action,
      project: view.project,
      history: id,
      revision: after,
      restartRequired: true,
      generated: [...generated.keys()],
    }
  })
}
