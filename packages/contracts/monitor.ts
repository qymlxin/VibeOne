import { z } from 'zod'
import type { Probe, RecordBase } from './model.ts'

export const monitorRule = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  interval: z.literal([30, 60, 300, 900, 3600]),
  failures: z.int().min(1).max(10),
  recoveries: z.int().min(1).max(10),
  severity: z.enum(['warning', 'critical']),
})
export type MonitorRule = z.infer<typeof monitorRule>
export type MonitorSample = { status: Probe['status']; at: string; latencyMs: number }
export interface MonitorState extends RecordBase {
  fingerprint: string
  control: number
  samples: MonitorSample[]
  summary?: string
  streak: number
  due: string
  hold?: boolean
  until?: string
  reason?: string
  actor?: string
  incident?: string
}
export type MonitorViewData = MonitorRule &
  Omit<MonitorState, 'createdAt' | 'updatedAt' | 'version'> & { late: boolean }
