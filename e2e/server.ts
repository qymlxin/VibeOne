import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from '../apps/server/server.ts'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import { quality } from '../tests/build-fixture.ts'
import { settings, testKey } from '../tests/fixtures.ts'
import { issuer, installIssuer } from './issuer.ts'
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
await installIssuer()
Object.assign(cfg, {
  oidc: { issuer, clientId: 'browser-fixture', secret: 'OIDC_SECRET', name: '星云集团' },
  users: [...cfg.users, { id: 'employee', subject: 'staff-id' }],
})
Object.assign(cfg.projects[0]!, {
  gitlab: {
    projectId: 42,
    projectUrl: 'https://gitlab.example/orders/team/shop',
    secret: 'GITLAB_KEY',
  },
  separateReviews: true,
  members: [...cfg.projects[0]!.members, { id: 'employee', name: '单点用户', roles: ['viewer'] }],
})
Object.assign(cfg, {
  projects: [
    ...cfg.projects,
    {
      id: 'RD',
      name: '团队试点',
      runnerKey: 'RD_RUNNER',
      runnerPolicy: { engines: ['codex'], readOnly: true, dailyStarts: 2 },
      members: [
        { id: 'admin', name: 'RD Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'RD Review', roles: ['reviewer'] },
      ],
    },
    {
      ...cfg.projects[0],
      id: 'CI',
      name: '订单构建',
      separateReviews: false,
      quality,
      promotionPath: ['stage', 'final'],
      environments: ['stage', 'final'].map((id) => ({
        id,
        name: id === 'stage' ? '预发演练' : '最终演练',
        production: false,
        checks: [id + '-ready'],
        delivery: 'manual',
      })),
      resources: ['stage', 'final'].map((environment) => ({
        id: environment + '-ready',
        name: '就绪检查',
        type: 'http',
        url: privateUrl + '/readyz',
        owner: 'admin',
        environment,
      })),
      runnerKey: undefined,
      intakeKey: undefined,
      alertKey: undefined,
      github: undefined,
      gitlab: undefined,
      members: [
        { id: 'admin', name: 'CI Owner', roles: ['admin'] },
        { id: 'reviewer', name: 'CI Review', roles: ['reviewer'] },
      ],
    },
  ],
})
const access = await createServer({
  config: loadConfig(cfg, (key) =>
    key === 'GITLAB_KEY' ? 'whsec_' + Buffer.alloc(32, 7).toString('base64') : testKey(key),
  ),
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
