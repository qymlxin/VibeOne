import assert from 'node:assert/strict'
import test from 'node:test'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { supervisor } from '../apps/deployer/runtime/supervisor.ts'

test('supervisorctl uses only the pinned private socket, exact process and two fixed actions', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'vos-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, 'supervisor.sock'),
    config = join(home, 'controller.conf')
  const server = createServer()
  server.listen(file)
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  await chmod(file, 0o700)
  const address = 'unix://' + file,
    body = '[supervisorctl]\nserverurl=' + address + '\n'
  await writeFile(config, body)
  const calls: string[][] = []
  const profile = { home, name: 'orders', config, checksum: hash(body) }
  let line = 'orders            RUNNING   pid 42, uptime 0:02:01'
  const adapter = supervisor(profile, async (program, args) => {
    calls.push([program, ...args])
    return line
  })
  assert.ok(await adapter.online())
  await adapter.restart(new AbortController().signal)
  assert.deepEqual(
    calls,
    ['status', 'restart'].map((action) => [
      'supervisorctl',
      '-c',
      config,
      '-s',
      address,
      action,
      'orders',
    ]),
  )
  for (line of [
    'other RUNNING pid 2, uptime',
    'orders STOPPED',
    'orders RUNNING pid 0, uptime',
    'orders RUNNING pid 2, uptime\nother RUNNING pid 3, uptime',
  ])
    assert.equal(await adapter.online(), false)
  await assert.rejects(
    supervisor({ ...profile, name: 'all' }, async () => assert.fail()).online(),
    /one Supervisor/,
  )
  await chmod(file, 0o707)
  await assert.rejects(adapter.online(), /socket/)
  await chmod(file, 0o700)
  const changed = body + '[include]\nfiles=*.ini\n'
  await writeFile(config, changed)
  await assert.rejects(adapter.restart(new AbortController().signal), /revision/)
  await assert.rejects(
    supervisor({ ...profile, checksum: hash(changed) }, async () => assert.fail()).online(),
    /dedicated/,
  )
  assert.equal(calls.length, 6)
})
