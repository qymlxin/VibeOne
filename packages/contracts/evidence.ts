import { z } from 'zod'
import { prometheusProof } from './prometheus.ts'
import { nodeCapacityProof } from './node-capacity.ts'
import { businessProof } from './business.ts'
import { objectProof } from './kube-objects.ts'
import { domainProof } from './domain-health.ts'
import { id, criterionIndices } from './commands.ts'
import { engines, roles, sources, taskRoles } from './model.ts'
import { runtimeKinds, sha256 as versionDigest } from './runtime.ts'
import { checkpoint, objectId } from './runner.ts'

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const time = z.iso.datetime()
const revision = z.int().positive()
const identity = z.strictObject({
  id,
  role: z.enum(taskRoles),
  owner: id,
  dependencies: z.array(id),
  criterionIndices: criterionIndices.optional(),
})
const taskCheckpoint = z.strictObject({
  id,
  owner: id,
  status: z.enum(['todo', 'doing', 'done']),
  completedBy: id.optional(),
  sequence: revision.optional(),
  evidenceSha256: sha256.optional(),
})
const verification = z.strictObject({ actor: id, verdict: z.enum(['pass', 'changes']), at: time })
const confirmedAttempt = z.strictObject({
  id,
  actor: id,
  action: z.enum(['deploy', 'rollback']),
  state: z.enum(['succeeded', 'failed']),
  at: time,
  dispatchedAt: time.optional(),
  receivedAt: time,
  receivedBy: id,
  evidenceSha256: sha256,
})
const attempt = z.discriminatedUnion('state', [
  confirmedAttempt,
  z.strictObject({
    id,
    actor: id,
    action: z.literal('deploy'),
    state: z.literal('cancelled'),
    at: time,
    cancelledAt: time,
    dispatchedAt: z.never().optional(),
    receivedAt: z.never().optional(),
    receivedBy: z.never().optional(),
    evidenceSha256: z.never().optional(),
  }),
])
const build = z.strictObject({
  id,
  revision,
  commit: objectId,
  tree: objectId.optional(),
  merge: z
    .strictObject({
      provider: z.enum(['github', 'gitlab']),
      projectId: z.int().positive(),
      number: z.int().positive(),
      targetDigest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  treeCheck: z.strictObject({ run: id, expected: objectId }).optional(),
  artifact: z.string().regex(/^pkg:oci\/[a-z0-9][a-z0-9._-]{0,79}@sha256%3[Aa][0-9a-f]{64}$/),
  status: z.enum(['passed', 'failed', 'incomplete']),
  checks: z.array(z.strictObject({ name: id, status: z.enum(['passed', 'failed', 'skipped']) })),
  required: z.array(id),
})

// An allowlist for the exported file. Keep prose and raw provider data out of all branches.
export const deliverySnapshot = z.strictObject({
  format: z.literal('io.vibeone.delivery.v1'),
  follows: z
    .strictObject({ id, version: revision, reasonSha256: sha256, replySha256: sha256.optional() })
    .optional(),
  project: id,
  requirement: z.strictObject({
    id,
    version: revision,
    owner: id,
    criteriaSha256: z.array(sha256),
  }),
  closure: z.strictObject({ sequence: revision, operator: id, at: time, evidenceSha256: sha256 }),
  sources: z.array(z.strictObject({ id, source: z.enum(sources) })),
  clarifications: z
    .array(
      z.strictObject({
        id,
        revision,
        actor: id,
        at: time,
        questionSha256: sha256,
        decisions: z.array(
          z.strictObject({
            actor: id,
            at: time,
            revision,
            outcome: z.enum(['answered', 'excluded', 'reopened']),
            noteSha256: sha256,
            replySha256: sha256.optional(),
          }),
        ),
      }),
    )
    .optional(),
  findings: z
    .array(
      z.strictObject({
        id,
        stage: z.enum(['review', 'codeReview']),
        designRevision: revision,
        submittedRevision: revision,
        revision,
        actor: id,
        at: time,
        anchorSha256: sha256,
        noteSha256: sha256,
        events: z.array(
          z.strictObject({
            actor: id,
            at: time,
            revision,
            submittedRevision: revision,
            action: z.enum(['reply', 'resolve', 'reopen']),
            noteSha256: sha256,
          }),
        ),
      }),
    )
    .optional(),
  designs: z.array(
    z.strictObject({
      revision,
      author: id,
      at: time,
      pages: z.int().nonnegative(),
      sourceRun: id.optional(),
      verification: verification.optional(),
      plan: z.array(identity).optional(),
    }),
  ),
  tasks: z.array(
    identity.extend({ completedBy: id.optional(), evidenceSha256: sha256.optional() }),
  ),
  runs: z.array(
    z.strictObject({
      id,
      revision,
      engine: z.enum(engines),
      role: z.enum(roles),
      task: id.optional(),
      requester: id,
      status: z.enum(['cancelled', 'interrupted', 'failed', 'succeeded']),
      at: time,
      checkpoint: checkpoint.optional(),
    }),
  ),
  decisions: z.array(
    z.strictObject({
      stage: z.enum(['review', 'codeReview', 'acceptance', 'release', 'rollback']),
      outcome: z.enum(['approve', 'return']),
      actor: id,
      at: time,
      revision,
      designRevision: revision.optional(),
      releaseId: id.optional(),
      buildId: id.optional(),
      reasonSha256: sha256,
      evidenceSha256: sha256.optional(),
      reopened: z.array(id).optional(),
      linkedTasks: z.array(taskCheckpoint).min(1).max(100).optional(),
      rework: z
        .strictObject({
          revision,
          selected: z.array(id).min(1).max(100),
          prior: z.array(taskCheckpoint).min(1).max(100),
        })
        .optional(),
    }),
  ),
  checks: z.array(
    z.strictObject({
      revision,
      criterion: z.int().nonnegative(),
      verdict: z.enum(['passed', 'failed', 'blocked']),
      actor: id,
      at: time,
      evidenceSha256: sha256,
    }),
  ),
  builds: z.array(build),
  releases: z
    .array(
      z.strictObject({
        id,
        environment: id,
        production: z.boolean(),
        delivery: z.enum(['manual', 'webhook']),
        at: time,
        applicant: id,
        rollbackApplicant: id.optional(),
        supplement: z
          .strictObject({
            attempt: id,
            resource: id,
            resourceRevision: sha256,
            kind: z.enum(['text', 'json']),
            approvedAt: time,
            approvedBy: id,
            reasonSha256: sha256,
          })
          .optional(),
        state: z.enum(['closed', 'rejected', 'failed', 'rolledBack', 'promoted']),
        promotion: z
          .strictObject({
            path: z.array(id).min(2).max(6),
            index: z.int().nonnegative(),
            revision: sha256,
            from: id.optional(),
            verification: z
              .strictObject({
                actor: id,
                at: time,
                evidenceSha256: sha256,
                recoveries: z.array(id),
              })
              .optional(),
          })
          .optional(),
        runtime: z
          .strictObject({
            kind: z.enum(runtimeKinds),
            profile: versionDigest,
            changeSha256: sha256,
          })
          .optional(),
        artifactSha256: sha256,
        fallbackSha256: sha256,
        buildId: id.optional(),
        attempts: z.array(attempt),
      }),
    )
    .min(1),
  observations: z.array(
    z.strictObject({
      id,
      resource: id,
      status: z.literal('healthy'),
      attempt: id,
      actor: id,
      startedAt: time,
      latencyMs: z.int().nonnegative(),
      business: z.strictObject({ resourceRevision: sha256, proof: businessProof }).optional(),
      prometheus: z.strictObject({ resourceRevision: sha256, proof: prometheusProof }).optional(),
      capacity: z.strictObject({ resourceRevision: sha256, proof: nodeCapacityProof }).optional(),
      kubeObject: z.strictObject({ resourceRevision: sha256, proof: objectProof }).optional(),
      domain: z.strictObject({ resourceRevision: sha256, proof: domainProof }).optional(),
      runtime: z.strictObject({ profile: versionDigest, digest: versionDigest }).optional(),
      image: z
        .strictObject({
          uid: z.uuid(),
          generation: revision,
          digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        })
        .optional(),
    }),
  ),
  recoveries: z.array(
    z.strictObject({
      id,
      origin: z.enum(['manual', 'alertmanager', 'monitor']),
      severity: z.enum(['critical', 'warning', 'info']),
      resource: id.optional(),
      environment: id.optional(),
      resolvedAt: time,
      resolvedBy: id.optional(),
    }),
  ),
})
export const deliveryEvidence = z.strictObject({ snapshot: deliverySnapshot, sha256 })
export type DeliveryEvidence = z.infer<typeof deliveryEvidence>
