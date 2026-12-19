import { z } from 'zod'
import { dnsName } from './images.ts'

export const objectKinds = ['StatefulSet', 'DaemonSet', 'Job', 'PersistentVolumeClaim'] as const
export type ObjectKind = (typeof objectKinds)[number]
export const objectLabels: Record<ObjectKind, string> = {
  StatefulSet: 'StatefulSet',
  DaemonSet: 'DaemonSet',
  Job: 'Job',
  PersistentVolumeClaim: 'PVC',
}
const routes = {
  StatefulSet: { prefix: 'apis/apps/v1', apiVersion: 'apps/v1', resource: 'statefulsets' },
  DaemonSet: { prefix: 'apis/apps/v1', apiVersion: 'apps/v1', resource: 'daemonsets' },
  Job: { prefix: 'apis/batch/v1', apiVersion: 'batch/v1', resource: 'jobs' },
  PersistentVolumeClaim: { prefix: 'api/v1', apiVersion: 'v1', resource: 'persistentvolumeclaims' },
} as const

export const clusterOrigin = z
  .url()
  .max(512)
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const u = new URL(value)
    return (
      u.protocol === 'https:' &&
      (u.origin === value || u.origin + '/' === value) &&
      (dnsName(u.hostname) || u.hostname.startsWith('[')) &&
      u.port !== '0'
    )
  })
  .transform((value) => new URL(value).origin)
export const kubeNamespace = z.string().regex(/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/)
export const kubeName = z.string().max(253).refine(dnsName)
export const jobWindow = z.int().min(1).max(10080)
const identity = z.strictObject({ namespace: kubeNamespace, name: kubeName, uid: z.uuid() })
export const objectTarget = z.discriminatedUnion('kind', [
  identity.extend({ kind: z.literal('StatefulSet') }),
  identity.extend({ kind: z.literal('DaemonSet') }),
  identity.extend({ kind: z.literal('Job'), maxAgeMinutes: jobWindow.default(60) }),
  identity.extend({ kind: z.literal('PersistentVolumeClaim') }),
])
export type ObjectTarget = z.infer<typeof objectTarget>

export function objectRoute(target: ObjectTarget) {
  const { namespace, name, kind } = objectTarget.parse(target)
  const { prefix, apiVersion, resource } = routes[kind]
  return {
    apiVersion,
    path: '/' + prefix + '/namespaces/' + namespace + '/' + resource + '/' + name,
  }
}

const positive = z.int().positive()
const bytes = z.string().regex(/^[1-9]\d{0,18}$/)
export const objectProof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('StatefulSet'), generation: positive, replicas: positive }),
  z.strictObject({ kind: z.literal('DaemonSet'), generation: positive, nodes: positive }),
  z
    .strictObject({
      kind: z.literal('Job'),
      startedAt: z.iso.datetime(),
      completedAt: z.iso.datetime(),
      maxAgeMinutes: jobWindow,
      succeeded: positive,
    })
    .refine((row) => Date.parse(row.startedAt) <= Date.parse(row.completedAt)),
  z
    .strictObject({
      kind: z.literal('PersistentVolumeClaim'),
      requestedBytes: bytes,
      capacityBytes: bytes,
    })
    .refine(
      ({ capacityBytes: a, requestedBytes: b }) =>
        a.length > b.length || (a.length === b.length && a >= b),
    ),
])
export type ObjectProof = z.infer<typeof objectProof>

export function jobIsCurrent(proof: Extract<ObjectProof, { kind: 'Job' }>, now: number) {
  const finished = Date.parse(proof.completedAt)
  return (
    Date.parse(proof.startedAt) <= finished &&
    finished <= now &&
    now - finished <= proof.maxAgeMinutes * 60000
  )
}
