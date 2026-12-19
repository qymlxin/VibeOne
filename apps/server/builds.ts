import { z } from 'zod'
import { id, line } from '../../packages/contracts/commands.ts'
import type { Build, Requirement } from '../../packages/contracts/model.ts'
import { digest, slug, type Project } from './config.ts'
import { noActiveRun } from './context.ts'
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
const report = z.object({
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
  customData: z.strictObject({
    requirement: id,
    revision: z.number().int().positive(),
    commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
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
  }),
})
const envelope = z.object({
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
function matches(project: Project, build: Build) {
  const policy = project.quality
  return (
    policy &&
    policy.source === build.source &&
    build.artifact.startsWith('pkg:oci/' + policy.package + '@') &&
    policy.required.every((name) =>
      build.checks.some((c) => c.name === name && c.status === 'passed'),
    )
  )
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
    const status = info.checks.some((c) => c.status === 'failed')
      ? 'failed'
      : passed
        ? 'passed'
        : 'incomplete'
    const build = store.insert(
      p,
      'build',
      {
        ...info,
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
        type: 'build.' + status,
        subject: key,
        requirement: item.id,
        note: build.name + ' · ' + info.commit + ' · ' + artifact,
      },
    )
    return { id: key, status, duplicate: false }
  })
}
export function latestBuild(store: Store, project: Project, item: Requirement) {
  if (item.build) return item.build
  if (!project.quality || item.stage !== 'development') return undefined
  const latest = store.list(project.id, 'build', { requirement: item.id, limit: 1 })[0]
  return latest?.revision === item.version ? latest : undefined
}
export function bindBuild(store: Store, project: Project, item: Requirement, id?: string) {
  if (!project.quality) {
    requireThat(!id, '当前项目未启用构建策略')
    return
  }
  const latest = latestBuild(store, project, item)
  requireThat(
    latest && latest.id === id && latest.status === 'passed' && matches(project, latest),
    '请核对当前版本的最新构建并通过所有必需检查',
    409,
  )
  item.build = latest
}
export function approvedArtifact(project: Project, item: Requirement, artifact: string) {
  const build = item.build
  if (!project.quality && !build) return true
  return (
    !!build && build.status === 'passed' && matches(project, build) && build.artifact === artifact
  )
}
export function requireArtifact(project: Project, item: Requirement, artifact: string) {
  if (item.build) requireThat(item.build.artifact === artifact, '只能发布已送审的构建制品', 409)
  requireThat(
    approvedArtifact(project, item, artifact),
    '当前构建策略与送审证据不一致，请退回开发',
    409,
  )
}
