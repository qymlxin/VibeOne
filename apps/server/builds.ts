import { publicTarget, type MergeEvidence } from '../../packages/contracts/merge.ts'
import { readMerge } from './merge.ts'
import { z } from 'zod'
import { checkpoint, objectId } from '../../packages/contracts/runner.ts'
import { id, line } from '../../packages/contracts/commands.ts'
import {
  buildPasses,
  canEditCode,
  roles,
  treeVerdict,
  type Build,
  type Requirement,
} from '../../packages/contracts/model.ts'
import { digest, slug, type Project, type Config } from './config.ts'
import { noActiveRun, requireNotWithdrawn } from './context.ts'
import { conflict, requireThat } from './errors.ts'
import type { Store } from './store.ts'

const type = 'dev.cdevents.build.finished.0.3.0'
const metadata = z.object({
  id: line,
  type: z.literal(type),
  source: line,
  timestamp: z.iso.datetime({ offset: true }),
  specversion: z.literal('0.5.0'),
})
export const report = z.object({
  context: metadata,
  subject: z.object({
    id: line,
    source: line.optional(),
    content: z.object({
      artifactId: line.refine((v) =>
        /^pkg:oci\/[a-z0-9][a-z0-9._-]{0,79}@sha256%3[Aa][0-9a-f]{64}$/.test(v),
      ),
    }),
  }),
  customDataContentType: z.literal('application/json').optional(),
  customData: z
    .strictObject({
      requirement: id,
      revision: z.number().int().positive(),
      commit: objectId,
      tree: objectId.optional(),
      change: z.int().positive().optional(),
      checks: z
        .array(z.strictObject({ name: slug, status: z.enum(['passed', 'failed', 'skipped']) }))
        .min(1)
        .max(60),
      url: z
        .url({ protocol: /^https$/ })
        .max(1800)
        .refine((s) => {
          const u = new URL(s)
          return !u.username && !u.password && !u.search
        })
        .optional(),
    })
    .refine((c) => c.tree === undefined || c.tree.length === c.commit.length),
})
export const envelope = z.object({
  specversion: z.literal('1.0'),
  id: line,
  source: line,
  type: z.literal(type),
  time: line,
  subject: line,
  datacontenttype: z.literal('application/json').optional(),
  data: report,
})
export function parseBuild(body: unknown, headers: Record<string, unknown>) {
  const structured =
    String(headers['content-type']).split(';')[0]?.trim().toLowerCase() ===
    'application/cloudevents+json'
  const event = envelope.parse(
    structured
      ? body
      : {
          specversion: headers['ce-specversion'],
          id: headers['ce-id'],
          source: headers['ce-source'],
          type: headers['ce-type'],
          subject: headers['ce-subject'],
          time: headers['ce-time'],
          data: body,
        },
  )
  const { context, subject } = event.data
  requireThat(
    context.id === event.id &&
      context.source === event.source &&
      context.type === event.type &&
      subject.id === event.subject &&
      context.timestamp === event.time,
    'CloudEvents 与 CDEvents 元数据不一致',
  )
  return event.data
}
// Jobs are inserted serially per requirement. Select the most recent started writer,
// including any failed attempt. Never fall back to an earlier success.
const editingRoles = JSON.stringify(roles.filter(canEditCode))
function candidate(
  store: Store,
  project: Project,
  item: Requirement,
): NonNullable<Build['treeCheck']> {
  const row = store.db
    .prepare(
      `SELECT id,status,json_extract(body,'$.result.checkpoint') AS state
   FROM records WHERE project=? AND kind='run' AND requirement=?
   AND json_extract(body,'$.startedAt') IS NOT NULL
   AND json_extract(body,'$.role') IN (SELECT value FROM json_each(?))
   ORDER BY rowid DESC LIMIT 1`,
    )
    .get(project.id, item.id, editingRoles)
  if (!row) return {}
  const run = String(row.id)
  if (row.status !== 'succeeded' || !row.state) return { run }
  const result = checkpoint.safeParse(JSON.parse(String(row.state)))
  return result.success && result.data.files > 0 ? { run, expected: result.data.tree } : { run }
}

export function acceptBuild(
  store: Store,
  project: Project,
  payload: ReturnType<typeof parseBuild>,
) {
  const p = project.id,
    policy = project.quality
  const { customData: info, context, subject } = payload
  requireThat(
    policy &&
      policy.source === context.source &&
      (!subject.source || subject.source === policy.source),
    '未授权的构建来源',
    403,
  )
  const artifact = subject.content.artifactId
  requireThat(artifact.startsWith('pkg:oci/' + policy.package + '@'), '未授权的制品名称', 403)
  requireThat(new Set(info.checks.map((c) => c.name)).size === info.checks.length, '构建检查项重复')
  const key = digest(JSON.stringify([context.source, context.id]))
  const signature = digest(JSON.stringify(payload))
  return store.atomic(() => {
    const prior = store.find(p, 'build', key)
    if (prior) {
      if (prior.digest !== signature) conflict('构建事件编号已用于不同的内容')
      return { id: key, status: prior.status, duplicate: true }
    }
    const item = store.get(p, 'requirement', info.requirement, info.revision)
    requireNotWithdrawn(item)
    requireThat(
      item.stage === 'development' &&
        item.tasks.length &&
        item.tasks.every((t) => t.status === 'done' && t.evidence),
      '请在任务完成后、代码送审前上报构建',
      409,
    )
    noActiveRun({ store, project }, item.id)
    const passed = policy.required.every((name) =>
      info.checks.some((c) => c.name === name && c.status === 'passed'),
    )
    const treeCheck = policy.requireRunnerTree ? candidate(store, project, item) : undefined
    const verdict = treeCheck ? treeVerdict({ ...info, treeCheck }) : undefined
    const preliminary =
      info.checks.some((c) => c.status === 'failed') || verdict === 'different'
        ? 'failed'
        : passed && (!treeCheck || verdict === 'matched')
          ? 'passed'
          : 'incomplete'
    const merge: MergeEvidence | undefined = policy.merge
      ? {
          ...publicTarget(policy.merge),
          number: info.change,
          state: preliminary !== 'passed' ? 'skipped' : info.change ? 'checking' : 'missing',
        }
      : undefined
    const status = merge && preliminary === 'passed' ? 'incomplete' : preliminary
    const build = store.insert(
      p,
      'build',
      {
        ...info,
        merge,
        treeCheck,
        source: policy.source,
        externalId: context.id,
        name: subject.id,
        artifact,
        required: policy.required,
        status,
        timestamp: context.timestamp,
        digest: signature,
      },
      key,
    )
    store.event(
      p,
      { id: 'system-ci', name: '持续集成' },
      {
        type: merge?.state === 'checking' ? 'build.checking' : 'build.' + status,
        subject: key,
        requirement: item.id,
        note:
          build.name +
          ' · ' +
          info.commit +
          ' · ' +
          artifact +
          (verdict ? ' · Git ' + verdict : ''),
      },
    )
    return { id: key, status, duplicate: false }
  })
}
// Persist first so that a slow provider, restart or duplicate cannot promote an older build.
export async function receiveBuild(
  store: Store,
  project: Project,
  payload: ReturnType<typeof parseBuild>,
  config: Config,
  http?: typeof fetch,
) {
  const result = acceptBuild(store, project, payload)
  const target = project.quality?.merge
  if (!target || result.duplicate) return result
  const build = store.get(project.id, 'build', result.id)
  if (build.merge?.state !== 'checking' || !build.change) return result
  const merge = await readMerge(config, target, build.change, build.requirement, build.commit, http)
  return store.atomic(() => {
    const status: Build['status'] =
      merge.state === 'matched' ? 'passed' : merge.state === 'mismatch' ? 'failed' : 'incomplete'
    store.save(project.id, 'build', { ...build, merge, status })
    store.event(
      project.id,
      { id: 'system-ci', name: '持续集成' },
      {
        type: 'build.' + status,
        subject: build.id,
        requirement: build.requirement,
        note:
          build.name +
          ' · ' +
          target.provider +
          ' #' +
          build.change +
          ' · ' +
          merge.state +
          ' · ' +
          build.commit,
      },
    )
    return { ...result, status }
  })
}
export function latestBuild(store: Store, project: Project, item: Requirement) {
  if (item.build) return item.build
  if (!project.quality || item.stage !== 'development') return undefined
  // Insertion order, unaffected by asynchronous lookups updating the row.
  const row = store.db
    .prepare(
      "SELECT id FROM records WHERE project=? AND kind='build' AND requirement=? ORDER BY rowid DESC LIMIT 1",
    )
    .get(project.id, item.id)
  const latest = row ? store.get(project.id, 'build', String(row.id)) : undefined
  if (latest?.revision !== item.version) return undefined
  if (
    latest.merge?.state === 'checking' &&
    Date.parse(store.now()) - Date.parse(latest.createdAt) > 30000
  )
    // A service restart can interrupt a lookup. Never infer a successful check.
    return { ...latest, merge: { ...latest.merge, state: 'unavailable' as const } }
  return latest
}
export function bindBuild(store: Store, project: Project, item: Requirement, id?: string) {
  if (!project.quality) {
    requireThat(!id, '当前项目未启用构建策略')
    return
  }
  const latest = latestBuild(store, project, item)
  requireThat(
    latest && latest.id === id && buildPasses(project.quality, latest),
    '请核对当前版本的最新构建并通过所有必需检查',
    409,
  )
  if (project.quality.requireRunnerTree) {
    const current = candidate(store, project, item)
    requireThat(
      current.expected && current.run === latest.treeCheck?.run && current.expected === latest.tree,
      '编码检查点已变化，请 CI 重新上报构建',
      409,
    )
  }
  item.build = latest
}
export function approvedArtifact(project: Project, item: Requirement, artifact: string) {
  const build = item.build
  if (!project.quality && !build) return true
  return !!build && buildPasses(project.quality, build) && build.artifact === artifact
}
export function requireArtifact(project: Project, item: Requirement, artifact: string) {
  if (item.build) requireThat(item.build.artifact === artifact, '只能发布已送审的构建制品', 409)
  requireThat(
    approvedArtifact(project, item, artifact),
    '当前构建策略与送审证据不一致，请退回开发',
    409,
  )
}
