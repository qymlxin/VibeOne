import { readFileSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { z } from 'zod'
import { imageBinding } from '../../packages/contracts/kubernetes.ts'

function origin(allowLocal = false) {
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
export type Credentials = { signingKey: string; receiptKey: string; token: string }
export type Secrets = () => Credentials
export function read(file: string, limit: number) {
  const info = statSync(file)
  if (!info.isFile() || info.size > limit) throw Error('Invalid input file')
  return readFileSync(file, 'utf8')
}
export function settings(dir: string) {
  const root = resolve(dir)
  const spec = receiverConfig.parse(JSON.parse(read(join(root, 'config.json'), 16384)))
  const secrets = credentials(root, 'KUBE_TOKEN')
  secrets()
  return { spec, secrets, root }
}

export function credentials(root: string, readName: 'KUBE_TOKEN' | 'RUNTIME_READ'): Secrets {
  function secrets() {
    const value = (name: string) => read(join(root, 'secrets', name), 32768).trim()
    const signingKey = value('DEPLOY_SIGN'),
      receiptKey = value('DEPLOY_RECEIPT'),
      token = value(readName)
    const keys = [signingKey, receiptKey, token]
    if (
      new Set(keys).size !== keys.length ||
      keys.some((key) => key.length < 32 || !/^[\x21-\x7e]+$/.test(key))
    )
      throw Error('Use three distinct file credentials')
    return { signingKey, receiptKey, token }
  }
  return secrets
}
