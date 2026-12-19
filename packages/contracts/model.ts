import type { PrometheusProof } from './prometheus.ts'
import type { NodeCapacityProof } from './node-capacity.ts'
import type { BusinessProof } from './business.ts'
import type { ObjectKind, ObjectProof } from './kube-objects.ts'
import type { DomainProof } from './domain-health.ts'
import type { MergeTarget, MergeEvidence } from './merge.ts'
import type { RuntimeTarget, RuntimeVersion, RuntimeChange } from './runtime.ts'
import type { ImageTarget } from './images.ts'
import type { Clarification } from './clarifications.ts'
import type { DeliveryEvidence } from './evidence.ts'
import type { ScreenSpec, LayoutReport } from './screens.ts'
export const permissions = [
  'admin',
  'product',
  'developer',
  'reviewer',
  'operator',
  'viewer',
] as const
export type Permission = (typeof permissions)[number]
export type Member = { id: string; name: string; roles: Permission[] }
export type Actor = Pick<Member, 'id' | 'name'>
export const allowed = (member: Member, ...anyOf: Permission[]) =>
  member.roles.includes('admin') || anyOf.some((role) => member.roles.includes(role))

export const stages = [
  'definition',
  'design',
  'review',
  'development',
  'codeReview',
  'acceptance',
  'release',
  'observation',
  'done',
] as const
export type Stage = (typeof stages)[number]
export const engines = ['codex', 'claude'] as const
export type Engine = (typeof engines)[number]
export const roles = [
  'analyst',
  'architect',
  'designer',
  'planner',
  'frontend',
  'backend',
  'developer',
  'reviewer',
  'qa',
  'sre',
] as const
export type Role = (typeof roles)[number]
export const taskRoles = ['frontend', 'backend', 'developer', 'qa', 'sre'] as const
export type TaskRole = (typeof taskRoles)[number]
export function taskPermissions(role: TaskRole): Permission[] {
  if (role === 'qa') return ['reviewer', 'developer']
  if (role === 'sre') return ['operator', 'developer']
  return ['developer']
}
export const coordinator = (member: Member) =>
  allowed(member, 'developer', 'product', 'reviewer', 'operator')
export const canTake = (member: Member, role?: TaskRole) =>
  role ? allowed(member, ...taskPermissions(role)) : coordinator(member)
export function needsHandover(members: Member[], item: Requirement) {
  const eligible = (id: string, role?: TaskRole) =>
    members.some((m) => m.id === id && canTake(m, role))
  return (
    item.status !== 'withdrawn' &&
    item.stage !== 'done' &&
    (!eligible(item.owner) ||
      item.tasks.some((t) => t.status !== 'done' && !eligible(t.owner, t.role)))
  )
}
export const stageRoles: Record<Stage, readonly Role[]> = {
  definition: ['analyst'],
  design: ['architect', 'designer', 'planner'],
  review: ['reviewer', 'architect'],
  development: ['frontend', 'backend', 'developer', 'qa', 'sre', 'reviewer'],
  codeReview: ['reviewer'],
  acceptance: ['qa'],
  release: ['sre'],
  observation: ['sre'],
  done: [],
}
export const canEditCode = (role: Role) =>
  role === 'frontend' || role === 'backend' || role === 'developer'
export const chatChannels = ['feishu', 'dingtalk', 'wecom'] as const
export const channelSources = [
  'manual',
  'github',
  'gitlab',
  'jira',
  ...chatChannels,
  'cloudevents',
  'incident',
] as const
export const sources = [...channelSources, 'csv'] as const
export type Source = (typeof sources)[number]
export interface RecordBase {
  id: string
  version: number
  createdAt: string
  updatedAt: string
}
export interface Intake extends RecordBase {
  source: Source
  imported?: import('./ticket-imports.ts').TicketOrigin
  wecom?: import('./wecom.ts').WecomEvidence
  conversation?: string
  externalId: string
  author: string
  origin: string
  url?: string
  text: string
  state: 'pending' | 'linked' | 'dismissed'
  requirement?: string
  reason?: string
}
export interface Brief {
  title: string
  description: string
  criteria: string[]
}
export interface Definition extends Brief {
  owner: string
  priority: 0 | 1 | 2 | 3
  due?: string
}
export interface DesignInput {
  screens?: ScreenSpec[]
  solution: string
  validation: string
  risks: string
}
export interface Design extends DesignInput {
  verification?: {
    actor: Actor
    at: string
    verdict: 'pass' | 'changes'
    notes: string
    report: LayoutReport
  }
  sourceRun?: string
  submittedPlan?: Task[]
  revision: number
  author: Actor
  at: string
}
export interface TaskInput {
  title: string
  role: TaskRole
  owner: string
  dependencies: string[]
  criterionIndices?: number[]
}
export interface Task extends TaskInput {
  id: string
  status: 'todo' | 'doing' | 'done'
  evidence?: string
  completedBy?: Actor
  completionSequence?: number
}
export function readyTask(item: Pick<Requirement, 'tasks'>, t: Task) {
  return t.dependencies.every((id) => item.tasks.find((x) => x.id === id)?.status === 'done')
}
export interface Build extends RecordBase {
  requirement: string
  revision: number
  source: string
  externalId: string
  name: string
  commit: string
  tree?: string
  treeCheck?: { run?: string; expected?: string }
  change?: number
  merge?: MergeEvidence
  artifact: string
  checks: { name: string; status: 'passed' | 'failed' | 'skipped' }[]
  required: string[]
  status: 'passed' | 'failed' | 'incomplete'
  url?: string
  timestamp: string
  digest: string
}
export interface QualityPolicy {
  merge?: MergeTarget
  requireRunnerTree?: boolean
  source: string
  package: string
  required: string[]
}
export function treeVerdict(build?: Pick<Build, 'tree' | 'treeCheck'>) {
  if (!build) return 'pending'
  if (!build.treeCheck?.run || !build.treeCheck.expected) return 'noCheckpoint'
  if (!build.tree) return 'missing'
  return build.tree === build.treeCheck.expected ? 'matched' : 'different'
}
function mergeVerified(policy: QualityPolicy, build: Build) {
  const target = policy.merge
  if (!target) return true
  const proof = build.merge
  return (
    proof?.state === 'matched' &&
    proof.provider === target.provider &&
    proof.projectUrl === target.projectUrl &&
    proof.projectId === target.projectId &&
    proof.branch === target.branch &&
    proof.commit === build.commit &&
    proof.number === build.change
  )
}
export function buildPasses(policy?: QualityPolicy, build?: Build) {
  if (!policy) return !build
  return (
    !!build &&
    build.status === 'passed' &&
    mergeVerified(policy, build) &&
    (!policy.requireRunnerTree || treeVerdict(build) === 'matched') &&
    policy.source === build.source &&
    build.artifact.startsWith('pkg:oci/' + policy.package + '@') &&
    policy.required.every((name) =>
      build.checks.some((c) => c.name === name && c.status === 'passed'),
    )
  )
}
export interface AcceptanceCheck {
  criterion: number
  verdict: 'passed' | 'failed' | 'blocked'
  evidence: string
  revision: number
  actor: Actor
  at: string
}
export interface Decision {
  acceptance?: {
    criteria: string[]
    checks: AcceptanceCheck[]
    linkedTasks?: import('./task-proof.ts').TaskCheckpoint[]
  }
  build?: Build
  designRevision?: number
  evidence?: string
  stage: 'review' | 'codeReview' | 'acceptance' | 'release' | 'rollback'
  actor: Actor
  at: string
  outcome: 'approve' | 'return'
  reason: string
  revision: number
  releaseId?: string
  reopened?: string[]
  rework?: import('./rework.ts').ReworkImpact
}
export interface ReleasePlan {
  environment: string
  artifact: string
  fallback: string
  strategy: string
}
export type DispatchState =
  'pending' | 'sending' | 'waiting' | 'uncertain' | 'succeeded' | 'failed' | 'cancelled'
export interface Dispatch {
  id: string
  action: 'deploy' | 'rollback'
  state: DispatchState
  at: string
  actor: Actor
  evidence?: string
  receivedAt?: string
  receivedBy?: Actor
  dispatchedAt?: string
  cancelledAt?: string
}
export interface Promotion {
  path: string[]
  index: number
  revision: string
  from?: string
  verification?: { actor: Actor; at: string; recoveries: string[] }
}
export interface Release extends ReleasePlan {
  businessPolicy?: 'http-v1'
  supplement?: {
    attempt: string
    resource: string
    resourceRevision: string
    kind: BusinessProof['kind']
    approvedBy: Actor
    approvedAt: string
    reason: string
  }
  runtime?: RuntimeTarget
  change?: RuntimeChange
  image?: ImageTarget
  promotion?: Promotion
  build?: Build
  id: string
  createdBy: Actor
  at: string
  state:
    | 'requested'
    | 'rejected'
    | 'approved'
    | 'deploying'
    | 'failed'
    | 'observing'
    | 'rollbackRequested'
    | 'rollbackApproved'
    | 'rollingBack'
    | 'rollbackFailed'
    | 'rolledBack'
    | 'promoted'
    | 'closed'
  production: boolean
  delivery: 'manual' | 'webhook'
  checks: string[]
  attempts: Dispatch[]
  previous?: 'observing' | 'failed' | 'rollbackFailed'
  rollbackReason?: string
  rollbackBy?: Actor
  observed?: string
  observations?: (Probe & { resourceName: string })[]
  targetRevision: string
}
export interface Withdrawal {
  actor: Actor
  at: string
  reason: string
  iteration?: { id: string; name: string }
}
export interface Requirement extends RecordBase, Definition {
  follows?: {
    id: string
    version: number
    reason: string
    reply?: import('./source-replies.ts').ReplyProof
  }
  status?: 'withdrawn'
  withdrawal?: Withdrawal
  clarifications?: Clarification[]
  findings?: import('./review-threads.ts').Finding[]
  createdBy: Actor
  stage: Stage
  designs: Design[]
  tasks: Task[]
  decisions: Decision[]
  lastManualRework?: import('./rework.ts').ManualRework
  checks?: AcceptanceCheck[]
  releases: Release[]
  evidence?: string
  submittedBy?: Actor
  submittedRevision?: number
  build?: Build
  taskSequence: number
}
export function acceptanceProgress(item: Requirement) {
  const latest = new Map<number, AcceptanceCheck>()
  for (const check of item.checks ?? [])
    if (check.revision === item.submittedRevision) latest.set(check.criterion, check)
  const total = item.criteria.length
  const passed = item.criteria.filter((_, i) => latest.get(i)?.verdict === 'passed').length
  return { total, passed, complete: total > 0 && total === passed }
}
export function reviewConflict(item: Requirement, member: string) {
  if (item.submittedBy?.id === member) return 'submitter'
  if (item.stage === 'review' && item.designs.at(-1)?.author.id === member) return 'author'
  if (
    (item.stage === 'codeReview' || item.stage === 'acceptance') &&
    item.tasks.some((t) => t.completedBy?.id === member)
  )
    return 'finisher'
  return undefined
}
export function observedChecks(release: Release) {
  return release.supplement ? [...release.checks, release.supplement.resource] : release.checks
}
export function canRework(item: Requirement) {
  const prior = item.releases.at(-1)
  return (
    item.stage === 'release' &&
    (!prior ||
      ['requested', 'approved', 'rejected', 'rolledBack', 'promoted'].includes(prior.state))
  )
}
export interface AuditEvent {
  seq: number
  project: string
  actor: Actor
  type: string
  subject: string
  requirement?: string
  note: string
  at: string
}
export interface Comment extends RecordBase {
  requirement: string
  actor: Actor
  text: string
}
export interface Incident extends RecordBase {
  requirement?: string
  resource?: string
  environment?: string
  origin: 'manual' | 'alertmanager' | 'monitor'
  severity: 'critical' | 'warning' | 'info'
  title: string
  detail: string
  status: 'open' | 'acknowledged' | 'resolved'
  coordinator?: Actor
  logCount?: number
  review?: import('./incident-review.ts').IncidentProgress
  acknowledgedBy?: Actor
  acknowledgedAt?: string
  resolvedBy?: Actor
  resolution?: string
  resolvedAt?: string
  intake?: string
}
export const resourceTypes = [
  'http',
  'tls',
  'dns',
  'kubernetes',
  'kubeobject',
  'runtime',
  'search',
  'tempo',
  'prometheus',
  'loki',
  'postgres',
  'mysql',
  'redis',
  'node',
] as const
export type ResourceType = (typeof resourceTypes)[number]
export interface Resource {
  id: string
  type: ResourceType
  business?: BusinessProof['kind']
  objectKind?: ObjectKind
  checksMount?: true
  windowSeconds?: number
  name: string
  owner: string
  environment: string
}
export interface Probe extends RecordBase {
  domain?: DomainProof
  business?: BusinessProof
  capacity?: NodeCapacityProof
  prometheus?: PrometheusProof
  kubeObject?: ObjectProof
  preview?: { id: string; version: number }
  runtime?: { profile: string; current: RuntimeVersion; candidate?: RuntimeVersion }
  image?: { uid: string; generation: number; digest: string }
  requirement?: string
  attempt?: string
  resource: string
  status: 'healthy' | 'unhealthy' | 'unknown'
  summary: string
  latencyMs: number
  checkedBy: Actor
  startedAt: string
  resourceRevision: string
}
export interface Environment {
  businessIssue?: string
  runtime?: RuntimeTarget
  runtimeResource?: string
  image?: ImageTarget
  occupiedBy?: string
  id: string
  name: string
  production: boolean
  delivery: 'manual' | 'webhook'
  checks: string[]
}
export interface TaskSuggestion {
  title: string
  role: TaskRole
  after: number[]
}
export interface Checkpoint {
  base: string
  tree: string
  files: number
}
export interface TestSuggestion {
  criterion: number
  title: string
  steps: string[]
  expected: string
}
export interface Result {
  summary: string
  cases?: TestSuggestion[]
  checkpoint?: Checkpoint
  design?: DesignInput
  plan?: TaskSuggestion[]
  brief?: Brief & { questions?: string[] }
  changes?: string[]
  diff?: string
  usage?: { input: number; output: number }
}
export const activeStates = ['queued', 'running', 'cancelling'] as const
export type RunState =
  (typeof activeStates)[number] | 'cancelled' | 'interrupted' | 'failed' | 'succeeded'
export type RunStep = {
  at: string
  tag: 'start' | 'read' | 'edit' | 'command' | 'message' | 'other'
  text: string
}
export const tracks = ['proposal', 'implementation', 'inspection'] as const
export type Track = (typeof tracks)[number]
export interface Sequence {
  id: string
  track: Track
  roles: Role[]
  previous: string[]
  stopped?: string
}
export interface RuntimeSummary {
  environment: string
  unresolved: Record<Incident['severity'], number>
  checks: {
    resource: string
    status: Probe['status'] | 'unchecked'
    measurement?: string
    startedAt?: string
    currentDeployment?: boolean
    stale?: boolean
  }[]
}
export interface Run extends RecordBase {
  incident?: import('./incident-review.ts').IncidentAnalysis
  runtime?: RuntimeSummary
  sequence?: Sequence
  requirement: string
  revision: number
  engine: Engine
  role: Role
  taskId?: string
  instruction: string
  requester: Actor
  status: RunState
  steps: RunStep[]
  result?: Result
  error?: string
  startedAt?: string
  finishedAt?: string
}
export const isActive = (run: Pick<Run, 'status'>) =>
  activeStates.some((state) => state === run.status)
export interface WorkOrder {
  expected?: Checkpoint
  project: string
  id: string
  requirement: string
  role: Role
  engine: Engine
  prompt: string
  lease: string
}
export interface Delivery extends RecordBase {
  event: AuditEvent
  subscription: string
  endpointRevision: string
  status: 'queued' | 'sending' | 'delivered' | 'failed'
  attempts: number
  nextAt: string
  message?: string
}
export interface EntityMap {
  dependency: import('./dependencies.ts').Dependency
  ticketImport: RecordBase & import('./ticket-imports.ts').Receipt & { entries: string[] }
  iteration: import('./iterations.ts').Iteration
  iterationWorkload: import('./workload.ts').WorkloadArchive
  monitor: import('./monitor.ts').MonitorState
  replyAddress: import('./feedback.ts').ReplyAddress
  replyThread: import('./source-replies.ts').ReplyThread
  sourceReply: import('./source-replies.ts').SourceReply
  intakeDraft: import('./intake-drafts.ts').IntakeDraft
  feedback: import('./feedback.ts').ReplyRecord
  evidence: RecordBase & DeliveryEvidence
  build: Build
  requirement: Requirement
  intake: Intake
  incident: Incident
  incidentBook: import('./incident-review.ts').IncidentBook
  run: Run
  comment: Comment
  probe: Probe
  delivery: Delivery
}
export type Kind = keyof EntityMap
