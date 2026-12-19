import { deliveryEvidence, deliverySnapshot } from '../../packages/contracts/evidence.ts'
import {
  observedChecks,
  type AuditEvent,
  type Requirement,
  type Task,
  type Build,
} from '../../packages/contracts/model.ts'
import type { TaskCheckpoint } from '../../packages/contracts/task-proof.ts'
import { digest } from './config.ts'
import type { Context } from './context.ts'
import { requireThat } from './errors.ts'
import type { Store } from './store.ts'

const optionalDigest = (v?: string) => (v === undefined ? undefined : digest(v))
const assignment = ({ id, owner, role, dependencies, criterionIndices }: Task) => ({
  id,
  owner,
  role,
  dependencies,
  criterionIndices,
})
const taskState = ({
  id,
  owner,
  status,
  completedBy,
  sequence,
  evidenceSha256,
}: TaskCheckpoint) => ({ id, owner, status, completedBy, sequence, evidenceSha256 })

export const relatedIncidents = `WHERE project=? AND kind='incident'
    AND (requirement=? OR json_extract(body,'$.environment')=? OR resource IN (SELECT value FROM json_each(?)))`

export function recoveries(store: Store, p: string, item: Requirement) {
  const release = item.releases.at(-1)!
  const since = release.attempts.at(-1)!.receivedAt!
  return store.db
    .prepare(
      `SELECT id,resource,body->>'$.environment' AS environment,body->>'$.origin' AS origin,
   body->>'$.severity' AS severity,coalesce(body->>'$.resolvedAt',updated) AS resolvedAt,body->>'$.resolvedBy.id' AS resolvedBy
   FROM records ${relatedIncidents} AND status='resolved' AND coalesce(body->>'$.resolvedAt',updated)>=?
   ORDER BY resolvedAt,id`,
    )
    .all(p, item.id, release.environment, JSON.stringify(observedChecks(release)), since)
    .map((row) => ({
      ...row,
      id: String(row.id),
      resource: row.resource ?? undefined,
      environment: row.environment ?? undefined,
      resolvedBy: row.resolvedBy ?? undefined,
    }))
}

function builds(item: Requirement) {
  const unique = new Map<string, Build>()
  for (const { build } of [...item.decisions, ...item.releases])
    if (build) unique.set(build.id, build)
  return Array.from(
    unique.values(),
    ({ id, revision, commit, tree, treeCheck, merge, artifact, status, checks, required }) => ({
      id,
      revision,
      commit,
      tree,
      merge:
        merge?.state === 'matched'
          ? {
              provider: merge.provider,
              projectId: merge.projectId,
              number: merge.number,
              targetDigest: digest(JSON.stringify([merge.projectUrl, merge.branch])),
            }
          : undefined,
      treeCheck:
        treeCheck?.run && treeCheck.expected
          ? { run: treeCheck.run, expected: treeCheck.expected }
          : undefined,
      artifact,
      status,
      required,
      checks: checks.map(({ name, status }) => ({ name, status })),
    }),
  )
}

export function freezeEvidence(store: Store, item: Requirement, event: AuditEvent) {
  const p = event.project
  // Project the full history without materializing raw messages, instructions, steps or diffs.
  const sources = store.db
    .prepare(
      "SELECT id,body->>'$.source' AS source FROM records WHERE project=? AND kind='intake' AND requirement=? ORDER BY rowid",
    )
    .all(p, item.id)
  const runs = store.db
    .prepare(
      `SELECT id,body->>'$.revision' AS revision,body->>'$.engine' AS engine,
   body->>'$.role' AS role,body->>'$.taskId' AS task,body->>'$.requester.id' AS requester,status,
   body->>'$.createdAt' AS at,body->>'$.result.checkpoint' AS checkpoint
   FROM records WHERE project=? AND kind='run' AND requirement=? ORDER BY rowid`,
    )
    .all(p, item.id)
    .map((row) => ({
      ...row,
      task: row.task ?? undefined,
      checkpoint: row.checkpoint ? JSON.parse(String(row.checkpoint)) : undefined,
    }))
  const snapshot = deliverySnapshot.parse({
    format: 'io.vibeone.delivery.v1',
    follows: item.follows && {
      id: item.follows.id,
      version: item.follows.version,
      reasonSha256: digest(item.follows.reason),
      replySha256: item.follows.reply?.sha256,
    },
    project: p,
    requirement: {
      id: item.id,
      version: item.version,
      owner: item.owner,
      criteriaSha256: item.criteria.map(digest),
    },
    closure: {
      sequence: event.seq,
      operator: event.actor.id,
      at: event.at,
      evidenceSha256: digest(event.note),
    },
    sources,
    clarifications: item.clarifications?.map((q) => ({
      id: q.id,
      actor: q.actor.id,
      at: q.at,
      revision: q.revision,
      questionSha256: digest(q.question),
      decisions: q.decisions.map((d) => ({
        actor: d.actor.id,
        at: d.at,
        revision: d.revision,
        outcome: d.outcome,
        noteSha256: digest(d.note),
        replySha256: d.reply?.sha256,
      })),
    })),
    findings: item.findings?.map((f) => ({
      id: f.id,
      stage: f.stage,
      designRevision: f.designRevision,
      submittedRevision: f.submittedRevision,
      revision: f.revision,
      actor: f.actor.id,
      at: f.at,
      anchorSha256: digest(f.anchor),
      noteSha256: digest(f.note),
      events: f.events.map((e) => ({
        action: e.action,
        submittedRevision: e.submittedRevision,
        revision: e.revision,
        actor: e.actor.id,
        at: e.at,
        noteSha256: digest(e.note),
      })),
    })),
    runs,
    designs: item.designs.map((d) => ({
      revision: d.revision,
      author: d.author.id,
      at: d.at,
      pages: d.screens?.length ?? 0,
      sourceRun: d.sourceRun,
      verification: d.verification && {
        actor: d.verification.actor.id,
        at: d.verification.at,
        verdict: d.verification.verdict,
      },
      plan: d.submittedPlan?.map(assignment),
    })),
    tasks: item.tasks.map((t) => ({
      ...assignment(t),
      completedBy: t.completedBy?.id,
      evidenceSha256: optionalDigest(t.evidence),
    })),
    decisions: item.decisions.map((d) => ({
      stage: d.stage,
      outcome: d.outcome,
      actor: d.actor.id,
      at: d.at,
      revision: d.revision,
      designRevision: d.designRevision,
      releaseId: d.releaseId,
      buildId: d.build?.id,
      reasonSha256: digest(d.reason),
      evidenceSha256: optionalDigest(d.evidence),
      reopened: d.reopened,
      linkedTasks: d.acceptance?.linkedTasks?.map(taskState),
      rework: d.rework && {
        revision: d.rework.revision,
        selected: d.rework.selected,
        prior: d.rework.prior.map(taskState),
      },
    })),
    checks: item.decisions.flatMap(
      (d) =>
        d.acceptance?.checks.map((c) => ({
          revision: c.revision,
          criterion: c.criterion,
          verdict: c.verdict,
          actor: c.actor.id,
          at: c.at,
          evidenceSha256: digest(c.evidence),
        })) ?? [],
    ),
    builds: builds(item),
    releases: item.releases.map((r) => ({
      id: r.id,
      environment: r.environment,
      production: r.production,
      delivery: r.delivery,
      at: r.at,
      applicant: r.createdBy.id,
      rollbackApplicant: r.rollbackBy?.id,
      supplement: r.supplement && {
        attempt: r.supplement.attempt,
        resource: r.supplement.resource,
        resourceRevision: r.supplement.resourceRevision,
        kind: r.supplement.kind,
        approvedAt: r.supplement.approvedAt,
        approvedBy: r.supplement.approvedBy.id,
        reasonSha256: digest(r.supplement.reason),
      },
      state: r.state,
      promotion: r.promotion && {
        ...r.promotion,
        verification: r.promotion.verification && {
          ...r.promotion.verification,
          actor: r.promotion.verification.actor.id,
          evidenceSha256: optionalDigest(r.observed),
        },
      },
      runtime:
        r.runtime && r.change
          ? {
              kind: r.runtime.kind,
              profile: r.runtime.profile,
              changeSha256: digest(JSON.stringify(r.change)),
            }
          : undefined,
      artifactSha256: digest(r.artifact),
      fallbackSha256: digest(r.fallback),
      buildId: r.build?.id,
      attempts: r.attempts.map((a) => ({
        id: a.id,
        actor: a.actor.id,
        action: a.action,
        state: a.state,
        at: a.at,
        ...(a.cancelledAt ? { cancelledAt: a.cancelledAt } : {}),
        dispatchedAt: a.dispatchedAt,
        receivedAt: a.receivedAt,
        receivedBy: a.receivedBy?.id,
        evidenceSha256: optionalDigest(a.evidence),
      })),
    })),
    observations: item.releases
      .flatMap((r) => r.observations ?? [])
      .map((o) => ({
        id: o.id,
        resource: o.resource,
        attempt: o.attempt,
        status: o.status,
        actor: o.checkedBy.id,
        startedAt: o.startedAt,
        latencyMs: o.latencyMs,
        business: o.business
          ? { resourceRevision: o.resourceRevision, proof: o.business }
          : undefined,
        prometheus: o.prometheus
          ? { resourceRevision: o.resourceRevision, proof: o.prometheus }
          : undefined,
        capacity: o.capacity
          ? { resourceRevision: o.resourceRevision, proof: o.capacity }
          : undefined,
        kubeObject: o.kubeObject
          ? { resourceRevision: o.resourceRevision, proof: o.kubeObject }
          : undefined,
        domain: o.domain ? { resourceRevision: o.resourceRevision, proof: o.domain } : undefined,
        image: o.image,
        runtime: o.runtime
          ? { profile: o.runtime.profile, digest: o.runtime.current.digest }
          : undefined,
      })),
    recoveries: recoveries(store, p, item),
  })
  store.insert(p, 'evidence', { snapshot, sha256: digest(JSON.stringify(snapshot)) }, item.id)
}

export function readEvidence({ store, project }: Context, id: string) {
  const { snapshot, sha256 } = store.get(project.id, 'evidence', id)
  const result = deliveryEvidence.safeParse({ snapshot, sha256 })
  requireThat(
    result.success &&
      result.data.snapshot.project === project.id &&
      result.data.snapshot.requirement.id === id &&
      digest(JSON.stringify(result.data.snapshot)) === sha256,
    '档案校验失败，请核对备份并联系管理员。',
    409,
    'invalid_evidence',
  )
  return result.data
}
