import { z } from 'zod'

// A separate allowlist prevents future Host fields from leaking through
// the aggregate-only App grant.
const count = z.number().int().nonnegative()
const tokens = z.string().regex(/^(0|[1-9][0-9]{0,39})$/)
const metrics = z.object({
  turns: count,
  queued: count,
  running: count,
  cancelling: count,
  cancelled: count,
  failed: count,
  interrupted: count,
  succeeded: count,
  contextErrors: count,
  reported: count,
  input: tokens,
  output: tokens,
})
export const summary = z.object({
  schemaVersion: z.literal(1),
  members: count,
  agents: count,
  sessions: count,
  archived: count,
  node: z.object({ online: z.boolean(), engines: z.array(z.enum(['codex', 'claude'])).max(2) }),
  total: metrics,
  last7: metrics,
  last30: metrics,
  days: z.array(metrics.extend({ date: z.string().regex(/^\d{4}-\d\d-\d\d$/) })).length(30),
  engines: z.object({ codex: metrics, claude: metrics }),
})
