import type { Ask } from './decisions.ts'
import type { Step, Usage, Claim } from './host.ts'

// Only this narrow, public projection may pass from an SDK into a Host turn.
export interface Input {
  home: string
  cwd: string
  key: string
  edit: boolean
  ask?: Ask
  controller: AbortController
  context?: string
  prompt: string
  effort?: Claim['effort']
  images?: Claim['images']
}
export interface Output {
  bind(id: string): void
  // The optional correlation key lives only for this turn. It must never reach the Host.
  step(kind: Step['kind'], text: string, slot?: string): void
  answer(text: string): void
  usage(counts: Usage): void
}
