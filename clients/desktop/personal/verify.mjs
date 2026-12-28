// Use a real personal Host and a window double to inspect process boundaries.
import assert from 'node:assert/strict'
import { populateKit } from '../../../scripts/chat-catalog-kit.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const home = mkdtempSync(join(tmpdir(), 'vo personal '))
const data = join(home, 'VibeOne-personal-v1')
const launch = join(home, 'Start.command')
const retained = join(home, 'Start-with-local-data.command')
const runtime = join(home, 'runtime')
const app = join(runtime, 'VibeOne.app/Contents')
const state = join(home, 'access')
const port = createServer()
port.listen(0, '127.0.0.1')
await once(port, 'listening')
const origin = 'http://127.0.0.1:' + port.address().port
const env = {
  HOME: home,
  CHAT_ORIGIN: 'https://example.invalid',
  CHAT_OWNER: 'forbidden',
  CHAT_LISTEN: '0.0.0.0:8999',
  VIBEONE_TOOLS: 'forbidden',
  OPENAI_API_KEY: 'forbidden',
  VO_PERSONAL_PORT: String(port.address().port),
}
await new Promise((resolve) => port.close(resolve))
let child, exit
let output = ''
async function start() {
  rmSync(state, { force: true })
  child = spawn(launch, [], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  exit = once(child, 'exit')
  child.stderr.on('data', (chunk) => {
    output += chunk
  })
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  for (let i = 0; i < 120 && !existsSync(state) && child.exitCode === null; i++) await delay(100)
  assert.ok(existsSync(state), 'window failed to open')
  assert.deepEqual(readFileSync(state, 'utf8').trimEnd().split('\n'), [
    origin,
    '--user-data-dir=' + data + '/desktop',
  ])
  await delay(100)
  assert.equal((await fetch(origin + '/healthz')).status, 200)
}
async function stop() {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
  try {
    const [status] = await exit
    assert.equal(status, 0)
  } finally {
    clearTimeout(timer)
  }
  await assert.rejects(fetch(origin + '/healthz'))
}
function reject(overrides = {}) {
  const result = spawnSync(launch, [], { env: { ...env, ...overrides }, timeout: 5000 })
  assert.equal(result.status, 1)
}
try {
  mkdirSync(join(app, 'MacOS'), { recursive: true })
  mkdirSync(join(app, 'Resources'))
  symlinkSync(fileURLToPath(new URL('Start.command', import.meta.url)), launch)
  symlinkSync(fileURLToPath(new URL('Start-with-local-data.command', import.meta.url)), retained)
  cpSync(join(root, 'apps/web/chat/dist'), join(runtime, 'web'), { recursive: true })
  const preview = await populateKit(join(runtime, 'web'))
  cpSync(
    join(root, 'crates/local-host/target/release/vibeone-local'),
    join(runtime, 'vibeone-local'),
  )
  writeFileSync(join(app, 'Resources/vibeone-tools'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  writeFileSync(
    join(app, 'MacOS/VibeOne'),
    `#!/bin/sh
if env | grep -q forbidden; then exit 2; fi
printf '%s\\n' "$CHAT_ORIGIN" "$@" > "$HOME/access.tmp"
mv "$HOME/access.tmp" "$HOME/access"
`,
    { mode: 0o700 },
  )
  function keep(input, overrides = {}, status = 0) {
    const result = spawnSync(retained, [], {
      env: { ...env, VO_PERSONAL_PORT: '4331', ...overrides },
      input,
      timeout: 5000,
    })
    assert.equal(result.status, status)
    return result.stdout.toString()
  }
  for (const reply of ['', '\n', 'keep\n', 'KEEP \n']) {
    const text = keep(reply)
    assert.ok(text.includes('plaintext') && text.includes('Cancelled'))
    assert.ok(!existsSync(data) && !existsSync(state))
  }
  keep('KEEP\n', { VO_PERSONAL_PORT: '4332' }, 1)
  reject({ VO_PERSONAL_PORT: '443' })
  assert.ok(!existsSync(data))
  await start()
  const kit = await (await fetch(origin + '/assets/apps/catalog.json')).json()
  assert.deepEqual(kit, preview)
  const key = readFileSync(join(data, 'owner.key'), 'utf8').trim()
  const node = readFileSync(join(data, 'node.key'), 'utf8').trim()
  reject()
  assert.equal((await fetch(origin + '/healthz')).status, 200)
  await stop()
  await start()
  assert.ok(readFileSync(join(data, 'owner.key'), 'utf8').trim() === key)
  assert.ok(!output.includes(key) && !output.includes(node))
  await stop()
  reject({ HOME: join(home, 'missing') })
  const secondary = join(home, 'secondary')
  mkdirSync(secondary)
  symlinkSync(data, join(secondary, 'VibeOne-personal-v1'))
  reject({ HOME: secondary })
  keep('KEEP\n', { HOME: secondary }, 1)
  const retainedHome = join(home, 'retained')
  mkdirSync(retainedHome)
  const rootDir = join(retainedHome, 'VibeOne-personal-v1')
  const text = keep('KEEP\n', { HOME: retainedHome })
  assert.deepEqual(readFileSync(join(retainedHome, 'access'), 'utf8').trimEnd().split('\n'), [
    'http://127.0.0.1:4331',
    '--user-data-dir=' + join(rootDir, 'desktop-local'),
    '--keep-personal-data',
  ])
  for (const role of ['owner', 'node'])
    assert.ok(!text.includes(readFileSync(join(rootDir, role + '.key'), 'utf8').trim()))
  assert.ok(!existsSync(join(rootDir, 'desktop-local-data.json')))
  console.log(
    'Personal temporary startup, explicit local choice, isolation, port collision, restart and shutdown verified',
  )
} finally {
  await stop()
  rmSync(home, { recursive: true, force: true })
}
