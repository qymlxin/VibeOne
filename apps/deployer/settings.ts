import { readFileSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { receiverConfig } from '../../packages/contracts/receiver.ts'
export { receiverConfig, type Destination } from '../../packages/contracts/receiver.ts'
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
