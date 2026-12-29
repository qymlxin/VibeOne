import { z } from 'zod'
import { dnsName, packagePattern, validRepository } from './images.ts'

const label = z.string().regex(/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/)
export const imageMapping = z.strictObject({
  uid: z.uuid(),
  container: label,
  repository: z.string().max(255).refine(validRepository),
})
export const imageBinding = imageMapping.extend({
  namespace: label,
  deployment: z.string().max(253).refine(dnsName),
  package: z.string().regex(packagePattern),
})

const count = z.int().nonnegative().default(0)
// Select only fields necessary to verify rollout state. Never persist an API response.
export const deploymentObject = z.object({
  kind: z.literal('Deployment'),
  metadata: z.object({
    name: z.string(),
    namespace: z.string(),
    generation: z.int().positive(),
    uid: z.string().optional(),
    resourceVersion: z.string().optional(),
    annotations: z.record(z.string(), z.string()).optional(),
    deletionTimestamp: z.string().nullish(),
  }),
  spec: z.object({
    replicas: z.int().nonnegative().default(1),
    paused: z.boolean().default(false),
    template: z
      .object({
        spec: z.object({ containers: z.array(z.object({ name: z.string(), image: z.string() })) }),
      })
      .optional(),
  }),
  status: z.object({
    observedGeneration: z.int().optional(),
    replicas: count,
    availableReplicas: count,
    updatedReplicas: count,
    readyReplicas: count,
    conditions: z
      .array(z.object({ type: z.string(), status: z.string(), reason: z.string().optional() }))
      .optional(),
  }),
})
export type DeploymentObject = z.infer<typeof deploymentObject>
export function isComplete({ metadata, spec, status }: DeploymentObject) {
  return (
    !spec.paused &&
    !metadata.deletionTimestamp &&
    spec.replicas > 0 &&
    status.observedGeneration === metadata.generation &&
    [status.replicas, status.readyReplicas, status.updatedReplicas, status.availableReplicas].every(
      (n) => n === spec.replicas,
    )
  )
}
export function selectedContainer(object: DeploymentObject, name: string) {
  const entries = object.spec.template?.spec.containers ?? []
  const index = entries.findIndex((c) => c.name === name)
  if (index < 0 || entries.findIndex((c, i) => i !== index && c.name === name) !== -1) return
  return { index, image: entries[index]!.image }
}
