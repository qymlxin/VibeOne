import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { loopback } from './fixtures.ts'
import {
  containerDriver,
  createArguments,
  composeOverride,
} from '../apps/deployer/runtime/containers.ts'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import {
  profileConfig,
  type SingleProfile,
  type ImageProfile,
} from '../apps/deployer/runtime/profile.ts'
import { nextDigest, priorDigest } from './runtime-fixture.ts'
const repository = 'registry.example/team/orders',
  binding = hash('profile'),
  id = 'd'.repeat(64)
const base = { name: 'orders', port: 8151, repository, probe: '/ready' }
const image = repository + '@' + priorDigest,
  next = repository + '@' + nextDigest
const signal = new AbortController().signal
for (const kind of ['docker', 'podman'] as const)
  test(kind + ' only manages dedicated isolated stateless containers', async () => {
    const profile = profileConfig.parse({ ...base, kind, containerPort: 8080 }) as SingleProfile
    const args = createArguments(profile, binding, nextDigest)
    for (const flag of [
      '--pull=never',
      '--read-only',
      '--security-opt=no-new-privileges',
      '--cap-drop=ALL',
      '127.0.0.1:8151:8080',
      'io.vibeone.profile=' + binding,
    ]) {
      assert.ok(args.includes(flag))
    }
    assert.equal(args.at(-1), next)
    assert.throws(() => createArguments(profile, binding, 'latest'))
    for (const fake of [
      id + '|other|' + image + '|true|' + binding + '||0',
      id + '|orders|' + image + '|true|other||0',
      id + '|orders|' + image + '|true|' + binding + '||1',
      id + '|orders|' + repository + ':latest|true|' + binding + '||0',
    ]) {
      const driver = containerDriver(profile, binding, 5, async (program, argv) => {
        assert.equal(program, kind)
        assert.equal(argv[1], 'inspect')
        return fake
      })
      await assert.rejects(driver.read())
    }
  })
test('Compose only applies a pinned override to one service and rejects drift in both files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vo-compose-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const url = await loopback(t, (_, res) => res.writeHead(200).end())
  const profile = {
    ...base,
    port: Number(new URL(url).port),
    kind: 'compose',
    file: join(root, 'compose.yaml'),
    override: join(root, 'version.yaml'),
    project: 'shop',
    checksum: hash('fixture'),
  } as const
  await writeFile(profile.file, 'fixture')
  await writeFile(profile.override, composeOverride(profile, priorDigest))
  const updates: string[][] = []
  const driver = containerDriver(profile, binding, 9, async (program, args) => {
    assert.equal(program, 'docker')
    if (args[0] === 'image') return JSON.stringify([next])
    if (args[0] === 'container')
      return [
        id,
        'shop-orders-1',
        image,
        'true',
        'shop/orders',
        'healthy',
        1,
        'running',
        JSON.stringify('2026-05-12T10:01:02.000Z'),
      ].join('|')
    if (args.includes('ps')) return id
    updates.push(args)
    return ''
  })
  const current = await driver.read(),
    candidate = await driver.candidate(nextDigest)
  assert.equal(current.healthy, true)
  await assert.rejects(driver.apply(current, candidate, signal), /durable Compose journal/)
  const checkpoints: string[] = []
  await driver.apply(current, candidate, signal, (phase) => checkpoints.push(phase))
  assert.deepEqual(checkpoints, ['replacing', 'submitting'])
  assert.equal(await readFile(profile.override, 'utf8'), composeOverride(profile, nextDigest))
  assert.deepEqual(updates[0]?.slice(-10), [
    'up',
    '--detach',
    '--no-build',
    '--no-deps',
    '--pull',
    'never',
    '--wait',
    '--wait-timeout',
    '9',
    'orders',
  ])
  await assert.rejects(driver.read(), /drift/)
  await writeFile(profile.file, 'new')
  await assert.rejects(driver.read(), /revision/)
  assert.equal(updates.length, 1)
})
test('Swarm pins a labelled service ID, checks every running task and detects replacements', async (t) => {
  const serviceId = 's'.repeat(25),
    updates: string[][] = []
  const url = await loopback(t, (_, res) => res.writeHead(200).end())
  const profile: ImageProfile = {
    ...base,
    port: Number(new URL(url).port),
    kind: 'swarm',
    serviceId,
  }
  let identity = serviceId,
    second = next
  const driver = containerDriver(profile, binding, 10, async (_, args) => {
    if (args[1] === 'ps')
      return image + '|Running 3 minutes ago\n' + second + '|Running 2 seconds ago'
    if (args[0] === 'image') return JSON.stringify([next])
    if (args[1] === 'inspect')
      return [identity, '74', 'orders', '2', image, 'completed', 'orders'].join('|')
    updates.push(args)
    return ''
  })
  assert.equal((await driver.read()).healthy, false)
  second = image
  const snap = await driver.read()
  assert.equal(snap.healthy, true)
  const candidate = await driver.candidate(nextDigest)
  await driver.apply(snap, candidate, signal)
  assert.deepEqual(updates, [
    ['service', 'update', '--detach=true', '--no-resolve-image', '--image', next, serviceId],
  ])
  identity = 'b'.repeat(25)
  await assert.rejects(driver.read(), /Unexpected/)
  await assert.rejects(driver.candidate(priorDigest), /staged/)
})
