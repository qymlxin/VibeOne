export interface WecomEvidence {
  messageId: string
  corporate: boolean
  sentAt?: string
  policy: string
  chat: 'single' | 'group'
}

// Admin diagnostics are fixed labels. Never pass the SDK frame or its error to a view.
export type WecomCheck =
  | 'ready'
  | 'accepted'
  | 'duplicate'
  | 'limited'
  | 'missingCorp'
  | 'missingTime'
  | 'missingBoth'
  | 'identity'
  | 'expired'
  | 'invalid'
  | 'failed'
