import { z } from 'zod'
export const checkIds = [
  'https',
  'people',
  'separation',
  'identity',
  'examples',
  'sources',
  'chat',
  'drafts',
  'runners',
  'completed',
  'prototype',
  'builds',
  'production',
  'deployment',
  'probes',
  'schedules',
  'incidents',
  'extensions',
] as const
export const readinessStates = ['blocked', 'pending', 'verified', 'unused'] as const
export type CheckId = (typeof checkIds)[number]
export type CheckState = (typeof readinessStates)[number]
export const checkResult = z.strictObject({
  id: z.enum(checkIds),
  status: z.enum(readinessStates),
  count: z.int().nonnegative(),
  total: z.int().nonnegative(),
})
export type CheckResult = z.infer<typeof checkResult>
export const readinessReport = z
  .strictObject({
    format: z.literal(1),
    project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
    captured: z.iso.datetime(),
    demo: z.boolean(),
    checks: z.array(checkResult).length(checkIds.length),
  })
  .refine((r) => r.checks.every((row, index) => row.id === checkIds[index]))
export type ReadinessReport = z.infer<typeof readinessReport>
