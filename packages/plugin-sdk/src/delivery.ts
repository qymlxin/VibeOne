import type { IncomingHttpHeaders } from 'node:http'
import { matchesRuntime, type RuntimeTarget } from './runtime.ts'
import { verifyRequest, type CloudEvent } from './events.ts'

export interface EventIdentity {
  source: string
  id: string
  subject: string
  time: string
}
export interface Ticket {
  author: string
  text: string
  origin?: string
  url?: string
}
export interface BuildEvidence {
  requirement: string
  revision: number
  commit: string
  tree?: string
  change?: number
  checks: { name: string; status: 'passed' | 'skipped' | 'failed' }[]
  url?: string
}
function envelope<T>(identity: EventIdentity, type: string, data: T): CloudEvent<T> {
  const { id, source, subject, time } = identity
  return {
    specversion: '1.0',
    id,
    source,
    type,
    subject,
    time,
    datacontenttype: 'application/json',
    data,
  }
}
export function intakeRequested(identity: EventIdentity, ticket: Ticket) {
  const { author, text, origin, url } = ticket
  return envelope(identity, 'io.vibeone.intake.requested', { author, text, origin, url })
}
export function buildFinished(
  identity: EventIdentity,
  artifactId: string,
  evidence: BuildEvidence,
) {
  const type = 'dev.cdevents.build.finished.0.3.0'
  const { id, time: timestamp, source, subject } = identity
  const { requirement, revision, commit, tree, change, checks, url } = evidence
  return envelope(identity, type, {
    context: { specversion: '0.5.0', id, source, type, timestamp },
    subject: { id: subject, source, content: { artifactId } },
    customDataContentType: 'application/json',
    customData: {
      requirement,
      revision,
      commit,
      ...(tree !== undefined ? { tree } : {}),
      ...(change !== undefined ? { change } : {}),
      checks: checks.map(({ name, status }) => ({ name, status })),
      url,
    },
  })
}
export interface ImageTarget {
  namespace: string
  deployment: string
  uid: string
  container: string
  repository: string
  package: string
}
const imageFields = [
  'namespace',
  'deployment',
  'uid',
  'container',
  'repository',
  'package',
] as const
function matchesImage(actual: unknown, expected?: ImageTarget) {
  if (expected === undefined) return actual === undefined
  return (
    !!actual &&
    typeof actual === 'object' &&
    !Array.isArray(actual) &&
    Object.keys(actual).length === imageFields.length &&
    imageFields.every(
      (key) =>
        typeof expected[key] === 'string' &&
        !!expected[key] &&
        (actual as Record<string, unknown>)[key] === expected[key],
    )
  )
}
export interface Deployment {
  runtime?: RuntimeTarget
  image?: ImageTarget
  project: string
  environment: string
  requirement: string
  release: string
  action: 'deploy' | 'rollback'
  attempt: string
  artifact: string
  fallback: string
}
export interface Destination {
  runtime?: RuntimeTarget
  image?: ImageTarget
  project: string
  environment: string
  signingKey: string
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function validId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value)
}
function artifact(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 180 &&
    value === value.trim() &&
    !/[\r\n\0]/.test(value)
  )
}
/** Verify the signed bytes and the expected single destination. Deduplicate before dispatch. */
export function readDeployment(
  raw: Buffer | string,
  headers: IncomingHttpHeaders,
  destination: Destination,
  now = Date.now(),
): Deployment {
  const { project, environment, signingKey } = destination
  const timestamp = headers['x-vibeone-timestamp'],
    signature = headers['x-vibeone-signature']
  if (
    typeof timestamp !== 'string' ||
    typeof signature !== 'string' ||
    signingKey.length < 32 ||
    !verifyRequest(raw, timestamp, signature, signingKey, now)
  )
    throw Error('Invalid delivery signature')
  let data: Partial<CloudEvent<Partial<Deployment>>>
  try {
    data = JSON.parse(raw.toString())
  } catch {
    throw Error('Invalid deployment event')
  }
  const task = data?.data
  if (
    !task ||
    data.specversion !== '1.0' ||
    data.datacontenttype !== 'application/json' ||
    !data.time ||
    !Number.isFinite(Date.parse(data.time)) ||
    !/^[A-Z][A-Z0-9]{1,11}$/.test(project) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(environment) ||
    !matchesImage(task.image, destination.image) ||
    !matchesRuntime(task.runtime, destination.runtime) ||
    (destination.runtime && destination.image) ||
    task.project !== project ||
    data.source !== '/vibeone/projects/' + project ||
    task.environment !== environment ||
    (task.action !== 'deploy' && task.action !== 'rollback') ||
    data.type !== 'io.vibeone.release.' + task.action + '.requested' ||
    !validId(task.attempt) ||
    !validId(task.release) ||
    data.id !== task.attempt ||
    headers['idempotency-key'] !== task.attempt ||
    typeof task.requirement !== 'string' ||
    !task.requirement.startsWith(project + '-') ||
    !/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/.test(task.requirement) ||
    data.subject !== task.requirement ||
    !artifact(task.artifact) ||
    !artifact(task.fallback) ||
    (task.action === 'rollback') !== (task.artifact === task.fallback)
  )
    throw Error('Deployment does not match the expected target')
  return {
    project,
    environment,
    ...(destination.runtime ? { runtime: { ...destination.runtime } } : {}),
    ...(destination.image ? { image: { ...destination.image } } : {}),
    requirement: task.requirement,
    attempt: task.attempt,
    release: task.release,
    action: task.action,
    artifact: task.artifact,
    fallback: task.fallback,
  }
}
/** Only the external pipeline can determine success. Never infer it from transport acceptance. */
export function deploymentReceipt(task: Deployment, success: boolean, evidence: string) {
  if (
    typeof success !== 'boolean' ||
    typeof evidence !== 'string' ||
    !evidence.trim() ||
    evidence.trim().length > 2400
  )
    throw Error('Expected execution outcome and evidence')
  const { requirement, attempt, artifact } = task
  return { requirement, attempt, artifact, success, evidence: evidence.trim() }
}
