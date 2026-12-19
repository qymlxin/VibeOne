import {
  deploymentObject,
  isComplete,
  selectedContainer,
  type DeploymentObject,
} from '../../packages/contracts/kubernetes.ts'
import { artifactDigest, asArtifact, pinnedDigest } from '../../packages/contracts/images.ts'
import { limitedText } from '../../packages/contracts/http.ts'
import type { Deployment } from '../../packages/plugin-sdk/src/delivery.ts'
import type { Destination, Secrets } from './settings.ts'
import type { Change, Entry } from './journal.ts'

const attemptKey = 'delivery.vibeone.io/attempt'
const attemptPath = '/metadata/annotations/delivery.vibeone.io~1attempt'
export class Declined extends Error {}
// All messages are fixed here. Never include cluster responses or secret values in a receipt.
function workload(spec: Destination, object: DeploymentObject) {
  const { metadata } = object,
    { image } = spec
  if (
    metadata.name !== image.deployment ||
    metadata.namespace !== image.namespace ||
    metadata.uid !== image.uid ||
    !metadata.resourceVersion ||
    metadata.deletionTimestamp ||
    object.spec.paused ||
    object.spec.replicas < 1
  )
    return
  return selectedContainer(object, image.container)
}
export function describe(spec: Destination, data: DeploymentObject) {
  const container = workload(spec, data)
  const digest = container && pinnedDigest(container.image, spec.image.repository)
  if (!digest || !isComplete(data)) throw new Declined('No ready pinned image on this workload')
  return {
    artifact: asArtifact(digest, spec.image),
    generation: data.metadata.generation,
    availableReplicas: data.status.availableReplicas,
  }
}
export function prepare(
  spec: Destination,
  job: Deployment,
  object: DeploymentObject,
  original?: Entry,
) {
  const { image } = spec
  const selected = workload(spec, object)
  if (!selected) throw new Declined('Workload identity, state or container changed')
  const digest = artifactDigest(job.artifact, image.package)
  const base = artifactDigest(job.fallback, image.package)
  if (!digest || !base) throw new Declined('Invalid image package')
  const next = image.repository + '@' + digest
  const { metadata } = object
  if (job.action === 'deploy') {
    if (!isComplete(object)) throw new Declined('Current rollout is incomplete')
    if (digest === base || selected.image !== image.repository + '@' + base)
      throw new Declined('Fallback differs from the running image')
  } else if (
    !original?.change ||
    original.state !== 'settled' ||
    original.job.action !== 'deploy' ||
    original.job.release !== job.release ||
    original.job.requirement !== job.requirement ||
    original.job.fallback !== job.artifact ||
    original.change.previous !== next ||
    original.change.next !== selected.image ||
    original.change.generation + 1 !== metadata.generation ||
    metadata.annotations?.[attemptKey] !== original.job.attempt
  )
    throw new Declined('Active release no longer matches the recorded deployment')
  const change: Change = {
    generation: metadata.generation,
    resourceVersion: metadata.resourceVersion!,
    previous: selected.image,
    next,
  }
  const path = '/spec/template/spec/containers/' + selected.index
  const patch = [
    { op: 'test', path: '/metadata/uid', value: image.uid },
    { op: 'test', path: '/metadata/resourceVersion', value: change.resourceVersion },
    { op: 'test', path: path + '/name', value: image.container },
    { op: 'test', path: path + '/image', value: change.previous },
    { op: 'replace', path: path + '/image', value: next },
    metadata.annotations
      ? { op: 'add', path: attemptPath, value: job.attempt }
      : { op: 'add', path: '/metadata/annotations', value: { [attemptKey]: job.attempt } },
  ]
  return { change, patch }
}
export function matchesChange(spec: Destination, entry: Entry, data: DeploymentObject) {
  return (
    !!entry.change &&
    workload(spec, data)?.image === entry.change.next &&
    data.metadata.annotations?.[attemptKey] === entry.job.attempt &&
    data.metadata.generation === entry.change.generation + 1
  )
}
export function outcome(spec: Destination, entry: Entry, data: DeploymentObject) {
  if (!matchesChange(spec, entry, data)) return 'drift'
  if (isComplete(data)) return 'ready'
  if (
    data.status.observedGeneration === data.metadata.generation &&
    data.status.conditions?.some(
      (c) =>
        c.type === 'Progressing' && c.status === 'False' && c.reason === 'ProgressDeadlineExceeded',
    )
  )
    return 'deadline'
  return 'progressing'
}
export function unchanged(spec: Destination, entry: Entry, data: DeploymentObject) {
  // A changed resourceVersion is required so a delayed conditional patch can no longer apply.
  return (
    !!entry.change &&
    workload(spec, data)?.image === entry.change.previous &&
    data.metadata.generation === entry.change.generation &&
    data.metadata.resourceVersion !== entry.change.resourceVersion &&
    data.metadata.annotations?.[attemptKey] !== entry.job.attempt
  )
}
export function cluster(spec: Destination, secrets: Secrets, send: typeof fetch = fetch) {
  const { namespace, deployment } = spec.image
  const url =
    spec.kubernetes + '/apis/apps/v1/namespaces/' + namespace + '/deployments/' + deployment
  async function call(patch?: ReturnType<typeof prepare>['patch']) {
    const headers: Record<string, string> = {
      authorization: 'Bearer ' + secrets().token,
      accept: 'application/json',
    }
    if (patch) headers['content-type'] = 'application/json-patch+json'
    const res = await send(url, {
      headers,
      method: patch ? 'PATCH' : 'GET',
      body: patch ? JSON.stringify(patch) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) {
      await res.body?.cancel()
      if (patch && [400, 401, 403, 404, 409, 415, 422].includes(res.status))
        throw new Declined('Cluster rejected the change (HTTP ' + res.status + ')')
      throw Error('Cluster request failed')
    }
    return deploymentObject.parse(JSON.parse(await limitedText(res, 4 * 1024 * 1024)))
  }
  return {
    read: () => call(),
    patch: (request: ReturnType<typeof prepare>['patch']) => call(request),
  }
}
