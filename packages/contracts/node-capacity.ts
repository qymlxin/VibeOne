import { z } from 'zod'

// Both checks need the same single, literal HTTPS or loopback endpoint.
export { businessUrl as nodeCapacityUrl } from './business.ts'

export const mountpoint = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (value) =>
      value === '/' ||
      (value.length <= 256 &&
        value.startsWith('/') &&
        value
          .slice(1)
          .split('/')
          .every(
            (part) => part !== '.' && part !== '..' && /^[-\p{L}\p{M}\p{N}._+]+$/u.test(part),
          )),
  )
const percent = z.int().min(1).max(100)
const minima = {
  minMemoryPercent: percent,
  minSpacePercent: percent,
  minInodesPercent: percent,
}
export const nodeCapacity = z.strictObject({ mountpoint, ...minima })
export type NodeCapacity = z.infer<typeof nodeCapacity>

const basisPoints = z.int().min(0).max(10_000)
export const nodeCapacityProof = z
  .strictObject({
    ...minima,
    memoryBp: basisPoints,
    spaceBp: basisPoints,
    inodesBp: basisPoints,
    writable: z.literal(true),
  })
  .refine(
    (proof) =>
      proof.memoryBp >= 100 * proof.minMemoryPercent &&
      proof.spaceBp >= 100 * proof.minSpacePercent &&
      proof.inodesBp >= 100 * proof.minInodesPercent,
  )
export type NodeCapacityProof = z.infer<typeof nodeCapacityProof>

// The probe revision independently binds this redacted proof to its endpoint and mount.
export function meetsCapacity(policy: NodeCapacity, proof: unknown): proof is NodeCapacityProof {
  const parsed = nodeCapacityProof.safeParse(proof)
  return (
    parsed.success &&
    parsed.data.minMemoryPercent === policy.minMemoryPercent &&
    parsed.data.minSpacePercent === policy.minSpacePercent &&
    parsed.data.minInodesPercent === policy.minInodesPercent
  )
}
