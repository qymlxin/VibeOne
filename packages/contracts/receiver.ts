import { z } from 'zod'
import { imageBinding } from './kubernetes.ts'

export function origin(allowLocal = false) {
  return z.url().refine((value) => {
    const url = new URL(value)
    return (
      url.origin === value &&
      (url.protocol === 'https:' ||
        (allowLocal &&
          url.protocol === 'http:' &&
          ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    )
  }, 'Use an explicit service origin without a trailing slash')
}
export const receiverConfig = z.strictObject({
  project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
  environment: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  image: imageBinding,
  kubernetes: origin(),
  workspace: origin(true),
  port: z.int().min(1024).max(65535).default(4320),
  rolloutSeconds: z.int().min(5).max(1800).default(300),
})
export type Destination = z.infer<typeof receiverConfig>
