import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, settings, testKey } from './fixtures.ts'
import { loadConfig } from '../apps/server/config.ts'
import { measure } from '../apps/server/probes.ts'

const database = (type: 'mysql' | 'redis', port?: number) => ({
  id: type,
  type,
  name: type,
  environment: 'stage',
  owner: 'Operations',
  user: 'watch',
  host: 'localhost',
  port,
  password: type.toUpperCase() + '_PASSWORD',
})
test('TLS database resources require DNS identity, fixed operations and separate credentials', (t) => {
  const { project } = fixture(t, {
    resources: [settings().projects[0]!.resources[0], database('mysql'), database('redis')],
  })
  assert.deepEqual(
    project.resources.flatMap((r) => ('port' in r ? [r.port] : [])),
    [3306, 6379],
  )
  for (const type of ['mysql', 'redis'] as const) {
    for (const patch of [
      { host: '127.0.0.1' },
      { host: '../server' },
      { host: 'db:3306' },
      { host: 'db?ssl=false' },
      { password: 'RUNNER_KEY' },
      { port: 65536 },
      { tls: false },
      { command: 'write' },
      { sql: 'other' },
      { database: 'orders' },
      { user: 'bad\0user' },
      ...(type === 'redis' ? [{ user: 'default' }] : []),
    ]) {
      const input = settings()
      Object.assign(input.projects[0]!, {
        resources: [...input.projects[0]!.resources, { ...database(type), ...patch }],
      })
      assert.throws(() => loadConfig(input, testKey), JSON.stringify(patch))
    }
  }
})
test(
  'a stalled MySQL or Redis handshake returns unknown, closes sockets and never retries',
  { timeout: 15000 },
  async (t) => {
    const connections = new Set<Socket>()
    let opened = 0
    const server = createServer((s) => {
      opened++
      connections.add(s)
      s.on('close', () => connections.delete(s))
      s.on('error', () => {})
      s.resume()
    })
    t.after(() => {
      for (const conn of connections) conn.destroy()
      server.close()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const { config, project } = fixture(t, {
      resources: [
        settings().projects[0]!.resources[0],
        database('mysql', address.port),
        database('redis', address.port),
      ],
    })
    const outcomes = await Promise.all(project.resources.slice(1).map((r) => measure(config, r)))
    assert.deepEqual(
      outcomes.map((r) => r.status),
      ['unknown', 'unknown'],
    )
    for (let i = 0; i < 20 && connections.size; i++) await delay(50)
    assert.equal(connections.size, 0)
    assert.equal(opened, 2)
    assert.doesNotMatch(JSON.stringify(outcomes), /localhost|watch|test-only/)
  },
)
