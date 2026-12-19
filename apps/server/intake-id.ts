import { digest } from './config.ts'
import type { Incoming } from './intake.ts'

export function intakeId(project: string, source: Incoming['source'], externalId: string) {
  return digest(JSON.stringify([project, source, externalId]))
}
