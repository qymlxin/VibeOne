import { z } from 'zod'
import { engines, roles } from './model.ts'
import { usageDates, usageWindows, type UsageReport } from './usage.ts'
export const usageQuery = z.strictObject({ days: z.enum(['7', '30', '90']).default('30') })
const counter = z.int().nonnegative()
const row = z
  .strictObject({
    day: z.iso.date(),
    engine: z.enum(engines),
    role: z.enum(roles),
    started: z.int().positive(),
    reported: counter,
    input: counter.nullable(),
    output: counter.nullable(),
  })
  .refine(
    (r) =>
      r.reported <= r.started &&
      (r.reported === 0
        ? r.input === null && r.output === null
        : r.input !== null && r.output !== null),
  )
export const usageReport = z
  .strictObject({
    format: z.literal(1),
    project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
    captured: z.iso.datetime(),
    demo: z.boolean(),
    days: z.literal(usageWindows),
    rows: z.array(row).max(90 * roles.length * engines.length),
  })
  .refine((data) => {
    const dates = new Set(usageDates(data.captured, data.days))
    const keys = new Set<string>()
    const totals = { input: 0, output: 0 }
    for (const row of data.rows) {
      const key = [row.day, row.engine, row.role].join('/')
      if (!dates.has(row.day) || keys.has(key)) return false
      keys.add(key)
      totals.input += row.input ?? 0
      totals.output += row.output ?? 0
    }
    return Number.isSafeInteger(totals.input) && Number.isSafeInteger(totals.output)
  }) satisfies z.ZodType<UsageReport>
