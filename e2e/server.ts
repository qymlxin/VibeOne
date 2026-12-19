import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from '../apps/server/server.ts'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import { settings, testKey } from '../tests/fixtures.ts'
import { demoUrl, port, privateUrl } from './urls.ts'

const root = mkdtempSync(join(tmpdir(), 'vibeone-e2e-'))
const path = join(root, 'demo.sqlite')
const demoSettings = demoConfig(demoUrl)
seedDemo(path, demoSettings)
const store = new Store(path)
const secured = new Store(':memory:')
const publicDir = resolve('apps/web/dist')
const app = await createServer({
  config: demoSettings,
  store,
  origin: demoUrl,
  publicDir,
  demo: true,
})
const cfg = settings()
Object.assign(cfg.projects[0]!, { separateReviews: true })
const access = await createServer({
  config: loadConfig(cfg, testKey),
  store: secured,
  origin: privateUrl,
  publicDir,
})
async function cleanup() {
  await Promise.all([app.close(), access.close()])
  store.close()
  secured.close()
  rmSync(root, { recursive: true, force: true })
}
try {
  await access.listen({ port: port + 1, host: '127.0.0.1' })
  await app.listen({ port, host: '127.0.0.1' })
} catch (e) {
  await cleanup()
  throw e
}
process.once('SIGTERM', cleanup)
process.once('SIGINT', cleanup)
