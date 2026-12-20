import type { Engine, Role } from './model.ts'
export const usageWindows = [7, 30, 90] as const
export type UsageWindow = (typeof usageWindows)[number]
export type UsageRow = {
  day: string
  engine: Engine
  role: Role
  started: number
  reported: number
  input: number | null
  output: number | null
}
export interface UsageReport {
  format: 1
  project: string
  captured: string
  demo: boolean
  days: UsageWindow
  rows: UsageRow[]
}
export function usageDates(at: string, days: UsageWindow) {
  const end = Date.parse(at.slice(0, 10) + 'T00:00:00Z')
  return Array.from({ length: days }, (_, n) =>
    new Date(end - (days - 1 - n) * 86400000).toISOString().slice(0, 10),
  )
}
