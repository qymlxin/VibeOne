import { z } from 'zod'
export const feedbackState = z.enum([
  'sending',
  'accepted',
  'rejected',
  'unknown',
  'confirmed',
  'missing',
])
