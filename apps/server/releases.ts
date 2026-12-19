import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { event } from '../../packages/plugin-sdk/src/events.ts'
import { id as key, line, note, type ReleaseCommand } from '../../packages/contracts/commands.ts'
import {
  canRework,
  observedChecks,
  type Actor,
  type Dispatch,
  type Probe,
  type Release,
  type Requirement,
} from '../../packages/contracts/model.ts'
import { approveSupplement, observationBusinessIssue } from './business-upgrades.ts'
import {
  matchesWindow,
  windowIsCurrent,
  type MetricLimit,
  type PrometheusWindow,
} from '../../packages/contracts/prometheus.ts'
import { meetsCapacity } from '../../packages/contracts/node-capacity.ts'
import { businessProof } from '../../packages/contracts/business.ts'
import { artifactDigest } from '../../packages/contracts/images.ts'
import {
  type Project,
  type Config,
  authorize,
  boundImage,
  boundRuntime,
  pathBusinessIssue,
} from './config.ts'
import { targetRevision, requirePath, pathMatches, planPromotion } from './promotions.ts'
import { assertPrerequisitesDelivered } from './dependencies.ts'
import { actor, type Context, loadRequirement, noActiveRun, update } from './context.ts'
import { requireThat, conflict } from './errors.ts'
import { deliver } from './http.ts'
import type { Store } from './store.ts'
import {
  jobIsCurrent,
  objectProof,
  type ObjectTarget,
} from '../../packages/contracts/kube-objects.ts'
import { wholeDaysLeft } from '../../packages/contracts/domain-health.ts'
import { manualState } from '../../packages/contracts/topology.ts'
import { resourceRevision } from './probes.ts'
import { exclusive, holder } from './environments.ts'
import { reopen } from './work.ts'
import { freezeEvidence, relatedIncidents, recoveries } from './evidence.ts'
import { approvedArtifact, requireArtifact } from './builds.ts'

const pipeline: Actor = { id: 'pipeline', name: '部署流水线' }
const maxAge = 10 * 60_000
function targetFor(project: Project, id: string) {
  const target = project.environments.find((row) => row.id === id)
  requireThat(target, '环境未配置或已下线')
  return target
}
function requireBusiness(project: Project, environment: string) {
  const issue = pathBusinessIssue(project, environment)
  if (issue) conflict(issue)
}
function current(item: Requirement) {
  const release = item.releases.at(-1)
  requireThat(release, '请先创建发布计划')
  return release
}
function targetArtifact(release: Release, attempt: Dispatch) {
  return attempt.action === 'deploy' ? release.artifact : release.fallback
}
function validTarget(project: Project, release: Release) {
  const target = targetFor(project, release.environment)
  requireThat(
    targetRevision(project, target) === release.targetRevision,
    '环境或观察项已变更，请先核对原配置',
    409,
  )
  return target
}
function saveReceipt(
  store: Store,
  p: string,
  item: Requirement,
  by: Actor,
  success: boolean,
  evidence: string,
) {
  const release = current(item),
    attempt = release.attempts.at(-1)!
  requireThat(
    ['deploying', 'rollingBack'].includes(release.state) &&
      ['waiting', 'sending', 'uncertain'].includes(attempt.state),
    '发布尝试未在等待回执',
    409,
  )
  attempt.state = success ? 'succeeded' : 'failed'
  attempt.evidence = evidence
  attempt.receivedAt = store.now()
  attempt.receivedBy = actor(by)
  if (attempt.action === 'rollback') {
    release.state = success ? 'rolledBack' : 'rollbackFailed'
    if (success) {
      item.stage = 'development'
      reopen(
        item,
        item.tasks.map((t) => t.id),
      )
      delete item.evidence
      delete item.build
    }
  } else {
    release.state = success ? 'observing' : 'failed'
    if (success) item.stage = 'observation'
  }
  const saved = store.save(p, 'requirement', item)
  store.event(p, by, {
    type: 'release.' + attempt.action + '.' + attempt.state,
    subject: attempt.id,
    requirement: item.id,
    note: evidence,
  })
  return { id: item.id, requirement: item.id, version: saved.version }
}

export const receipt = z.strictObject({
  requirement: key,
  attempt: z.uuid(),
  artifact: line,
  success: z.boolean(),
  evidence: note,
})
export function confirm(
  store: Store,
  project: Project,
  environment: string,
  data: z.infer<typeof receipt>,
) {
  const p = project.id
  return store.atomic(() => {
    const item = store.get(p, 'requirement', data.requirement)
    const release = current(item),
      attempt = release.attempts.at(-1)
    requireThat(
      release.delivery === 'webhook' &&
        release.environment === environment &&
        attempt?.id === data.attempt,
      '回执与当前发布尝试不匹配',
      409,
    )
    requireThat(targetArtifact(release, attempt) === data.artifact, '制品与回执不匹配', 409)
    if (attempt.receivedAt) {
      if ((attempt.state === 'succeeded') !== data.success || attempt.evidence !== data.evidence)
        conflict('回执与已确认的结果冲突')
      return { id: item.id, duplicate: true }
    }
    return saveReceipt(store, p, item, pipeline, data.success, data.evidence)
  })
}

function objectBlock(target: ObjectTarget, value: unknown, attempt: Dispatch, now: number) {
  const proof = objectProof.safeParse(value)
  if (!proof.success || proof.data.kind !== target.kind)
    return '缺少匹配的对象检查结果，请重新检查。'
  if (target.kind !== 'Job' || proof.data.kind !== 'Job') return
  if (proof.data.maxAgeMinutes !== target.maxAgeMinutes) return '任务有效期配置已变更，请重新检查。'
  if (!jobIsCurrent(proof.data, now))
    return '上次完成已超过 ' + target.maxAgeMinutes + ' 分钟，请重新执行并检查。'
  if (!(Date.parse(proof.data.startedAt) > Date.parse(attempt.dispatchedAt ?? attempt.at)))
    return '需要在本次下发后启动的 Job，请核对执行时间。'
}

function windowBlock(
  window: PrometheusWindow,
  limit: MetricLimit,
  probe: Probe | undefined,
  after: number,
  now: number,
) {
  // Older Prometheus versions can include the exact left boundary of a range.
  const earliest = (Math.floor(after / 1000) + 1 + window.seconds) * 1000
  if (!Number.isFinite(earliest)) return '无法核对观察窗口时间，请核对回执。'
  if (now < earliest) {
    const at = new Date(earliest).toISOString().slice(0, 19).replace('T', ' ')
    return '需完整观察 ' + window.seconds + ' 秒，最早于 ' + at + ' UTC 复查。'
  }
  if (!probe) return
  const proof = probe.prometheus
  if (!matchesWindow(window, limit, proof)) return '缺少与当前策略匹配的连续样本，请重新检查。'
  const end = Date.parse(proof.endedAt)
  const started = Date.parse(probe.startedAt)
  if (
    end < earliest ||
    end < started - 1000 ||
    end > started + probe.latencyMs + 1000 ||
    !windowIsCurrent(proof, now)
  )
    return '观察窗口已过期或包含变更前的数据，请重新检查。'
}

function observationEvidence(store: Store, project: Project, item: Requirement) {
  const p = project.id,
    release = current(item)
  const attempt = release.attempts.at(-1)
  const since = attempt?.receivedAt
  const issues: string[] = []
  const evidence: NonNullable<Release['observations']> = []
  const related = relatedIncidents
  const checks = observedChecks(release)
  const args = [p, item.id, release.environment, JSON.stringify(checks)]
  const lastRecovery = store.db
    .prepare(
      `SELECT MAX(COALESCE(json_extract(body,'$.resolvedAt'),updated)) AS at FROM records ${related} AND status='resolved' AND updated>=?`,
    )
    .get(...args, since ?? '')?.at
  const recovered =
    typeof lastRecovery === 'string' && since && lastRecovery >= since ? lastRecovery : undefined
  const now = Date.parse(store.now())
  const other = holder(store, p, release.environment, item.id)
  const business = observationBusinessIssue(project, release, now)
  if (business) issues.push(business)
  if (other) issues.push('环境正由 ' + other.requirement + ' 占用')
  for (const id of checks) {
    const r = project.resources.find((row) => row.id === id)
    const probe = store.list(p, 'probe', { resource: id, limit: 1 })[0]
    const success =
      r &&
      attempt &&
      probe?.status === 'healthy' &&
      probe.attempt === attempt.id &&
      probe.requirement === item.id &&
      probe.resourceRevision === resourceRevision(r)
        ? probe
        : undefined
    if (r?.type === 'prometheus' && r.window && since) {
      const after = Math.max(
        Date.parse(since),
        Date.parse(recovered ?? since),
        Date.parse(release.supplement?.approvedAt ?? since),
      )
      const block = windowBlock(r.window, r, success, after, now)
      if (block) {
        issues.push(r.name + ' · ' + block)
        continue
      }
    }
    if (r?.type === 'kubeobject' && attempt && success) {
      const block = objectBlock(r.target, success.kubeObject, attempt, now)
      if (block) {
        issues.push(r.name + ' · ' + block)
        continue
      }
    }
    if (
      r?.type === 'tls' &&
      probe?.domain?.type === 'tls' &&
      probe.attempt === attempt?.id &&
      probe.requirement === item.id &&
      probe.resourceRevision === resourceRevision(r) &&
      wholeDaysLeft(Date.parse(probe.domain.expiresAt), now) < r.minDays
    ) {
      issues.push(r.name + ' · 剩余有效期不足 ' + r.minDays + ' 天，请续期后重新检查。')
      continue
    }
    if (
      !r ||
      !probe ||
      !since ||
      probe.attempt !== attempt.id ||
      probe.requirement !== item.id ||
      probe.startedAt <= since ||
      (release.supplement && probe.startedAt <= release.supplement.approvedAt) ||
      (recovered && probe.startedAt <= recovered) ||
      manualState(probe, now) !== 'healthy' ||
      (r.type === 'node' && r.capacity && !meetsCapacity(r.capacity, probe.capacity)) ||
      (r.type === 'http' &&
        r.acceptance &&
        (!businessProof.safeParse(probe.business).success ||
          probe.business?.kind !== r.acceptance.kind)) ||
      (r.type === 'tls' && (probe.domain?.type !== 'tls' || probe.domain.minDays !== r.minDays)) ||
      (r.type === 'dns' &&
        (probe.domain?.type !== 'dns' ||
          probe.domain.record !== r.record ||
          probe.domain.matched !== r.expected.length)) ||
      (r.type === 'kubernetes' &&
        r.image &&
        (probe.image?.uid !== r.image.uid ||
          !release.image ||
          probe.image.digest !== artifactDigest(release.artifact, release.image.package))) ||
      (r.type === 'runtime' &&
        (!release.runtime ||
          !release.change ||
          !probe.runtime ||
          probe.runtime.profile !== release.runtime.profile ||
          probe.runtime.current.digest !==
            artifactDigest(release.artifact, release.runtime.package) ||
          JSON.stringify(probe.runtime.current) !== JSON.stringify(release.change.candidate))) ||
      probe.resourceRevision !== resourceRevision(r)
    ) {
      issues.push(
        (r?.name ?? id) +
          (recovered && (!probe || probe.startedAt <= recovered)
            ? ' 需要在关联事件恢复后重新检查'
            : r?.type === 'prometheus' && r.window
              ? ' 需重新检查连续样本，结果有效期 ' + Math.min(600, r.window.seconds) + ' 秒'
              : ' 需要部署后取得的健康结果，有效期 10 分钟'),
      )
    } else evidence.push({ ...probe, resourceName: r.name })
  }
  const incident = store.db
    .prepare(`SELECT 1 FROM records ${related} AND status IN ('open','acknowledged') LIMIT 1`)
    .get(...args)
  if (incident) issues.push('存在未解决的关联事件')
  return { issues, evidence }
}
export function observationBlocks(store: Store, project: Project, item: Requirement) {
  return observationEvidence(store, project, item).issues
}

export function releaseCommand(ctx: Context, c: ReleaseCommand) {
  const { member, project, store } = ctx
  const item = loadRequirement(ctx, c, 'operator', 'reviewer', 'developer')
  requireThat(item.stage === 'release' || item.stage === 'observation', '需要先通过评审和验收', 409)
  noActiveRun(ctx, item.id)
  const by = actor(member)
  let message: string
  if (c.type === 'release.plan') {
    authorize(member, 'operator', 'developer')
    const prior = item.releases.at(-1)
    requireThat(
      item.stage === 'release' &&
        (!prior || ['failed', 'rejected', 'rolledBack', 'promoted'].includes(prior.state)),
      '当前计划尚未结束',
    )
    assertPrerequisitesDelivered(ctx, item.id)
    requireThat(c.artifact !== c.fallback, '发布版本和回退版本必须不同')
    const target = targetFor(project, c.environment)
    requireBusiness(project, target.id)
    requireArtifact(project, item, c.artifact)
    const image = boundImage(project, c.environment)
    const binding = boundRuntime(project, c.environment)
    const runtime = binding?.target
    let change: Release['change']
    if (binding && runtime) {
      const sample = store.list(project.id, 'probe', { resource: binding.id, limit: 1 })[0]
      const age = sample ? Date.parse(store.now()) - Date.parse(sample.startedAt) : Infinity
      requireThat(
        sample &&
          sample.id === c.preview &&
          sample.checkedBy.id === member.id &&
          sample.preview?.id === item.id &&
          sample.preview.version === item.version &&
          sample.resourceRevision === resourceRevision(binding) &&
          sample.status === 'healthy' &&
          age >= 0 &&
          age <= maxAge &&
          sample.runtime?.profile === runtime.profile &&
          sample.runtime.candidate,
        '请重新核验部署目标和制品，预检结果有效期为 10 分钟',
        409,
      )
      const { current, candidate } = sample.runtime
      requireThat(
        candidate.digest === artifactDigest(c.artifact, runtime.package) &&
          current.digest === artifactDigest(c.fallback, runtime.package) &&
          current.digest !== candidate.digest,
        '发布或回退制品与预检结果不符',
        409,
      )
      change = { current, candidate }
    } else requireThat(!c.preview, '此环境未绑定部署目标')
    if (image) {
      const selected = artifactDigest(c.artifact, image.package)
      const previous = artifactDigest(c.fallback, image.package)
      requireThat(
        selected && previous && selected !== previous,
        '发布和回退须为同一个包的不同镜像摘要',
      )
    }
    item.releases.push({
      ...(target.production ? { businessPolicy: 'http-v1' as const } : {}),
      runtime,
      change,
      image,
      promotion: planPromotion(project, item, c.environment),
      build: item.build,
      id: randomUUID(),
      at: store.now(),
      createdBy: by,
      state: 'requested',
      environment: target.id,
      delivery: target.delivery,
      production: target.production,
      checks: [...target.checks],
      artifact: c.artifact,
      fallback: c.fallback,
      strategy: c.strategy,
      targetRevision: targetRevision(project, target),
      attempts: [],
    })
    return update(ctx, item, c.type, target.name + ' · ' + c.artifact)
  }
  if (c.type === 'release.rework') {
    authorize(member, 'reviewer')
    const prior = item.releases.at(-1)
    requireThat(canRework(item), '仅限下发前退回开发，已下发请核对回执或申请回滚', 409)
    const plan =
      prior && (prior.state === 'requested' || prior.state === 'approved') ? prior : undefined
    if (plan) plan.state = 'rejected'
    const reopened = reopen(
      item,
      item.tasks.map((t) => t.id),
    )
    item.decisions.push({
      actor: by,
      at: store.now(),
      outcome: 'return',
      stage: 'release',
      reason: c.reason,
      releaseId: plan?.id,
      revision: item.version,
      build: item.build,
      evidence: item.evidence,
      reopened,
    })
    delete item.evidence
    delete item.build
    item.stage = 'development'
    return update(ctx, item, c.type, c.reason)
  }
  const release = current(item)
  switch (c.type) {
    case 'release.supplement': {
      authorize(member, 'reviewer')
      requireThat(
        item.stage === 'observation' && release.state === 'observing',
        '仅限正在观察的历史生产计划',
        409,
      )
      validTarget(project, release)
      requirePath(project, release)
      exclusive(store, project.id, release.environment, item.id)
      release.supplement = approveSupplement(ctx, release, c)
      message = release.supplement.resource + ' · ' + release.supplement.resourceRevision
      break
    }
    case 'release.decide': {
      authorize(member, 'reviewer')
      const back = release.state === 'rollbackRequested'
      requireThat(back || release.state === 'requested', '没有待审批的计划', 409)
      if (c.outcome === 'approve') {
        validTarget(project, release)
        exclusive(store, project.id, release.environment, item.id)
        if (!back) {
          requirePath(project, release)
          requireBusiness(project, release.environment)
          requireArtifact(project, item, release.artifact)
        }
        const applicant = back ? release.rollbackBy : release.createdBy
        if (release.production || project.separateReviews)
          requireThat(applicant?.id !== by.id, '需要由申请人之外的成员审批', 403)
      }
      item.decisions.push({
        actor: by,
        at: store.now(),
        outcome: c.outcome,
        reason: c.reason,
        revision: item.version,
        stage: back ? 'rollback' : 'release',
        releaseId: release.id,
        build: back ? undefined : release.build,
      })
      if (back) release.state = c.outcome === 'approve' ? 'rollbackApproved' : release.previous!
      else release.state = c.outcome === 'approve' ? 'approved' : 'rejected'
      message = release.state + ' · ' + c.reason
      break
    }
    case 'release.dispatch': {
      authorize(member, 'operator')
      validTarget(project, release)
      exclusive(store, project.id, release.environment, item.id)
      const back = release.state === 'rollbackApproved'
      requireThat(back || release.state === 'approved', '尚未批准或已下发，请勿重复执行', 409)
      if (!back) {
        requirePath(project, release)
        requireBusiness(project, release.environment)
        requireArtifact(project, item, release.artifact)
      }
      const attempt: Dispatch = {
        id: randomUUID(),
        actor: by,
        at: store.now(),
        action: back ? 'rollback' : 'deploy',
        state: release.delivery === 'manual' ? 'waiting' : 'pending',
      }
      release.attempts.push(attempt)
      release.state = back ? 'rollingBack' : 'deploying'
      message = release.environment + ' · ' + targetArtifact(release, attempt) + ' · ' + attempt.id
      break
    }
    case 'release.receipt': {
      authorize(member, 'operator')
      requireThat(
        release.delivery === 'manual' && !release.production,
        '流水线发布只能使用经鉴权的回执',
        403,
      )
      requireThat(release.attempts.at(-1)?.id === c.attempt, '发布尝试已过期', 409)
      return saveReceipt(store, project.id, item, by, c.success, c.evidence)
    }
    case 'release.rollback': {
      authorize(member, 'operator')
      requireThat(
        release.state === 'observing' ||
          release.state === 'failed' ||
          release.state === 'rollbackFailed',
        '当前不可申请回滚',
        409,
      )
      release.previous = release.state
      release.rollbackBy = by
      release.rollbackReason = c.reason
      release.state = 'rollbackRequested'
      message = c.reason
      break
    }
    case 'release.promote':
    case 'release.close': {
      authorize(member, 'operator')
      requireThat(
        release.state === 'observing' && item.stage === 'observation',
        '尚未收到成功部署回执',
      )
      validTarget(project, release)
      exclusive(store, project.id, release.environment, item.id)
      requirePath(project, release)
      const path = release.promotion
      const next = path?.path[path.index + 1]
      if (path) requireArtifact(project, item, release.artifact)
      if (c.type === 'release.close') requireThat(!next, '本环境通过后还需验证下一环境', 409)
      else requireThat(next === c.nextEnvironment, '下一环境不匹配，请核对发布路径', 409)
      const { issues, evidence } = observationEvidence(store, project, item)
      requireThat(!issues.length, issues.join('，'), 409)
      release.observations = evidence
      release.observed = c.evidence
      if (c.type === 'release.promote') {
        requireThat(path && next, '当前环境已是最后一站', 409)
        path.verification = {
          actor: by,
          at: store.now(),
          recoveries: recoveries(store, project.id, item).map((r) => r.id),
        }
        release.state = 'promoted'
        item.stage = 'release'
        return update(ctx, item, c.type, release.environment + ' → ' + next + ' · ' + c.evidence)
      }
      release.state = 'closed'
      item.stage = 'done'
      const saved = store.save(project.id, 'requirement', item)
      const event = store.event(project.id, by, {
        type: c.type,
        subject: item.id,
        requirement: item.id,
        note: c.evidence,
      })
      freezeEvidence(store, saved, event)
      return { id: item.id, requirement: item.id, version: saved.version }
    }
  }
  return update(ctx, item, c.type, message)
}

// Reserve once before I/O. A process crash or ambiguous HTTP result requires reconciliation.
// A receipt racing the HTTP response wins. Never redeploy a reserved attempt automatically.
export class Pipelines {
  readonly config: Config
  readonly store: Store
  constructor(config: Config, store: Store) {
    this.config = config
    this.store = store
  }
  async drain() {
    const { store, config } = this
    const rows = store.db
      .prepare(
        `SELECT project,id FROM records WHERE kind='requirement' AND status IN ('release','observation') AND json_extract(body,'$.releases[#-1].attempts[#-1].state') IN ('pending','sending')`,
      )
      .all()
    for (const row of rows) {
      const p = String(row.project),
        key = String(row.id)
      const project = config.projects.find((proj) => proj.id === p)
      if (!project) continue
      const job = store.atomic(() => {
        const item = store.get(p, 'requirement', key)
        const release = current(item),
          attempt = release.attempts.at(-1)
        if (!attempt || !['pending', 'sending'].includes(attempt.state)) return
        const target = project.environments.find((env) => env.id === release.environment)
        if (
          !target ||
          target.delivery !== 'webhook' ||
          holder(store, p, release.environment, item.id) ||
          targetRevision(project, target) !== release.targetRevision ||
          (attempt.action === 'deploy' &&
            (!pathMatches(project, release) ||
              !approvedArtifact(project, item, release.artifact))) ||
          attempt.state === 'sending' ||
          attempt.dispatchedAt !== undefined ||
          attempt.receivedAt !== undefined
        ) {
          if (
            attempt.state === 'sending' &&
            Date.parse(store.now()) - Date.parse(attempt.dispatchedAt!) < 30000
          )
            return
          attempt.state = 'uncertain'
          store.save(p, 'requirement', item)
          store.event(p, pipeline, {
            type: 'release.uncertain',
            subject: attempt.id,
            requirement: key,
            note: '需核对流水线与环境配置',
          })
          return
        }
        // Pending is written before any outbound call. Never synthesize a pipeline receipt.
        if (attempt.action === 'deploy') {
          const issue = pathBusinessIssue(project, release.environment)
          if (issue) {
            attempt.state = 'cancelled'
            attempt.cancelledAt = store.now()
            release.state = 'rejected'
            store.save(p, 'requirement', item)
            store.event(p, pipeline, {
              type: 'release.cancelled',
              subject: attempt.id,
              requirement: key,
              note: '发送前撤销。' + issue,
            })
            return
          }
        }
        attempt.state = 'sending'
        attempt.dispatchedAt = store.now()
        store.save(p, 'requirement', item)
        const payload = event(
          p,
          attempt.id,
          'release.' + attempt.action + '.requested',
          key,
          attempt.at,
          {
            project: p,
            requirement: key,
            release: release.id,
            attempt: attempt.id,
            environment: release.environment,
            action: attempt.action,
            artifact: targetArtifact(release, attempt),
            image: release.image,
            runtime: release.runtime,
            fallback: release.fallback,
          },
        )
        return { payload, target }
      })
      if (!job) continue
      let status = 0
      try {
        status = await deliver(job.target.url, config.secret(job.target.signingKey), job.payload)
      } catch {
        /* outcome unknown */
      }
      store.atomic(() => {
        const item = store.get(p, 'requirement', key)
        const attempt = current(item).attempts.at(-1)
        if (attempt?.id !== job.payload.id || attempt.state !== 'sending') return
        attempt.state = status >= 200 && status < 300 ? 'waiting' : 'uncertain'
        store.save(p, 'requirement', item)
        store.event(p, pipeline, {
          type: 'release.' + attempt.state,
          subject: attempt.id,
          requirement: key,
          note: status ? 'HTTP ' + status : '连接中断，请核对下发结果',
        })
      })
    }
  }
}
