import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireLease } from '../../packages/contracts/lease.ts'
import { files, fromFile } from './instance.ts'
import { loadConfig } from './config.ts'
import { Store } from './store.ts'
import { createServer } from './server.ts'
import { demoConfig, seedDemo } from './demo.ts'

const demo = process.argv.includes('--demo')
const port = Number(process.env.VIBEONE_PORT ?? (demo ? 4317 : 4318))
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid VIBEONE_PORT')
const host = demo ? '127.0.0.1' : (process.env.VIBEONE_BIND ?? '127.0.0.1')
const origin = (!demo && process.env.VIBEONE_ORIGIN) || 'http://127.0.0.1:' + port
const url = new URL(origin)
if (
  url.origin !== origin ||
  (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.protocol !== 'https:')
)
  throw Error('Use an HTTPS origin without a path, or loopback HTTP')
const at = process.argv.indexOf('--instance')
if (
  at !== -1 &&
  (demo ||
    process.env.VIBEONE_CONFIG ||
    process.env.VIBEONE_SECRETS_DIR ||
    process.env.VIBEONE_DATA_DIR)
)
  throw Error('Do not mix --instance with demo or environment file paths')
const instance = at === -1 ? undefined : files(process.argv[at + 1] || '.vibeone/company')
const dir = instance?.data ?? resolve(process.env.VIBEONE_DATA_DIR ?? '.data')
const publicDir = fileURLToPath(new URL('../web/dist/', import.meta.url))
if (!existsSync(join(publicDir, 'index.html'))) throw Error('Run npm run build first')
if (!instance) mkdirSync(dir, { recursive: true, mode: 0o700 })
function localConfig() {
  if (instance) return fromFile(instance.config, instance.secrets)
  const file = process.env.VIBEONE_CONFIG
  if (file) return fromFile(file, process.env.VIBEONE_SECRETS_DIR)
  if (process.env.VIBEONE_SECRETS_DIR) throw Error('A secret mount requires VIBEONE_CONFIG')
  if (host !== '127.0.0.1' || url.hostname !== '127.0.0.1')
    throw Error('Remote service requires VIBEONE_CONFIG')
  const path = join(dir, 'owner.key')
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' })
  console.info('Local access key file:', path)
  return loadConfig(
    {
      users: [{ id: 'owner', key: 'LOCAL_OWNER' }],
      projects: [
        { id: 'VO', name: 'VibeOne', members: [{ id: 'owner', name: '管理员', roles: ['admin'] }] },
      ],
    },
    () => readFileSync(path, 'utf8').trim(),
  )
}
const lease = acquireLease(join(dir, 'service.lock.sqlite'))
const config = demo ? demoConfig(origin) : localConfig()
const database = join(dir, demo ? 'demo.sqlite' : 'delivery.sqlite')
if (demo) seedDemo(database, config)
const store = new Store(database)
const app = await createServer({ config, store, origin, demo, publicDir, background: true })
await app.listen({ host, port })
console.info('VibeOne' + (demo ? ' · local demo' : '') + ' · ' + origin)
async function close() {
  await app.close()
  store.close()
  lease.close()
}
process.once('SIGINT', close)
process.once('SIGTERM', close)
