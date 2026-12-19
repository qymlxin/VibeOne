import type { DependencyCounts, DependencyGroup } from './dependencies.ts'
import type { Capacity } from './capacity.ts'
import type { Relation } from './links.ts'
import type {
  Actor,
  Build,
  QualityPolicy,
  Member,
  Requirement,
  Intake,
  Incident,
  AuditEvent,
  Engine,
  Environment,
  Probe,
  Run,
  RuntimeSummary,
  TestSuggestion,
  Delivery,
  Comment,
  Release,
} from './model.ts'

export interface ProjectRef {
  id: string
  name: string
}
export interface Session {
  sessionRevision?: string
  login: { key: boolean; enterprise?: string; invitation?: boolean }
  demo: boolean
  user: Actor | null
  projects: ProjectRef[]
}
export interface Integration {
  id: string
  name: string
  kind: 'issue' | 'chat' | 'draft' | 'alert' | 'plugin' | 'engine' | 'event' | 'build' | 'metric'
  status:
    'restricted' | 'disabled' | 'configured' | 'starting' | 'connected' | 'disconnected' | 'failed'
  description: string
  wecomCheck?: import('./wecom.ts').WecomCheck
}
export interface Workspace {
  project: ProjectRef
  member: Member
  members: Member[]
  separateReviews: boolean
  requirePrototype: boolean
  quality?: QualityPolicy
  favorites: string[]
  available: Engine[]
  capacity?: Capacity
  sourceReplies?: number
  draftBot?: 'ark' | 'bailian' | 'enterprise'
  draftTarget?: import('./intake-drafts.ts').DraftTarget
  environments: Environment[]
  resources: import('./topology.ts').Asset[]
  integrations: Integration[]
  notificationRevision: string
  counts: {
    notifications: number
    pending: number
    reviews: number
    incidents: number
    runs: number
  }
  latest: number
}
export type Head = Pick<
  Requirement,
  'id' | 'updatedAt' | 'title' | 'stage' | 'status' | 'priority' | 'owner' | 'due' | 'version'
> & {
  dependencies?: DependencyCounts
  release?: Pick<Release, 'state' | 'environment' | 'artifact'>
  assignment?: { owner: boolean; open: number; ready: number; doing?: number }
}
export type RunSummary = Omit<Run, 'steps' | 'result' | 'runtime' | 'incident'>
export type WithdrawalLock = 'run' | 'release' | 'dispatch' | 'feedback'
export interface BusinessReview {
  canApprove: boolean
  configured: boolean
  choices: { resource: string; resourceRevision: string; kind: 'json' | 'text' }[]
}
export interface Detail {
  businessReview?: BusinessReview
  replySource?: boolean
  dependencyEditable: boolean
  dependencies: DependencyGroup
  withdrawalLock?: WithdrawalLock
  iteration?: { id: string; version: number; name: string; end: string }
  intakeDraft?: string
  promotion?: { path: string[]; index: number; changed: boolean }
  links: Page<Relation>
  hasEvidence: boolean
  testPlan?: { run: string; cases: TestSuggestion[] }
  runtime?: { digest: string; summary: RuntimeSummary }
  build?: Build
  item: Requirement
  sources: Intake[]
  runs: RunSummary[]
  events: AuditEvent[]
  comments: Comment[]
  incidents: Incident[]
  blocks: string[]
}
export interface QueueMap {
  requirement: Head
  intake: Intake
  incident: Incident
  run: RunSummary
  delivery: Delivery
  audit: AuditEvent
  probe: Probe
}
export type QueueName = keyof QueueMap
export interface Page<T> {
  total: number
  offset: number
  items: T[]
}
