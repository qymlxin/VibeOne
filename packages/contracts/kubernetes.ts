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
