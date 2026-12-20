import type { Actor, Task } from './model.ts'

export interface TaskCheckpoint {
  id: string
  owner: string
  status: Task['status']
  completedBy?: string
  sequence?: number
  evidenceSha256?: string
}

export interface CompletionProof {
  sequence: number
  at: string
  actor: Actor
  evidence: string
}
