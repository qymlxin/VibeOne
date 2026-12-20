import { pinnedDigest, validDigest } from '../../../packages/contracts/images.ts'
import { hash } from './bundles.ts'
import type { ImageProfile, SingleProfile } from './profile.ts'
import {
  assertSnapshot,
  Unchanged,
  checkedText,
  fileIdentity,
  invoke,
  probe,
  replaceFile,
  type Snapshot,
  type Driver,
  type Invoke,
} from './platform.ts'
type Compose = Extract<ImageProfile, { kind: 'compose' }>
type Swarm = Extract<ImageProfile, { kind: 'swarm' }>
const containerId = /^[0-9a-f]{64}$/
function ref(profile: ImageProfile, digest: string) {
  if (!validDigest(digest)) throw Error('Expected an immutable version')
  return profile.repository + '@' + digest
}
function imageDigest(profile: ImageProfile, image: string) {
  const digest = pinnedDigest(image, profile.repository)
  if (!digest) throw Error('Unexpected image repository or digest')
  return digest
}
export function createArguments(p: SingleProfile, binding: string, digest: string, name = p.name) {
  return [
    'container',
    'create',
    '--name',
    name,
    '--pull=never',
    '--label',
    'io.vibeone.profile=' + binding,
    '--read-only',
    '--security-opt=no-new-privileges',
    '--cap-drop=ALL',
    '--publish',
    '127.0.0.1:' + p.port + ':' + p.containerPort,
    '--user',
    p.user,
    '--pids-limit',
    '256',
    '--memory',
    p.memoryMB + 'm',
    '--cpus',
    String(p.cpus),
    '--restart',
    'unless-stopped',
    ref(p, digest),
  ]
}
export function composeOverride(p: Compose, digest: string) {
  return JSON.stringify({ services: { [p.name]: { image: ref(p, digest) } } }, null, 2) + '\n'
}
function composeArgs(p: Compose) {
  return [
    'compose',
    '--env-file',
    '/dev/null',
    '--project-name',
    p.project,
    '--file',
    p.file,
    '--file',
    p.override,
  ]
}
function readContainer(data: string, profile: ImageProfile) {
  const [id, name, image, running, owner, health, mounts, status, startedAt, extra] =
    data.split('|')
  if (
    !id ||
    !containerId.test(id) ||
    !name ||
    !image ||
    !['true', 'false'].includes(running ?? '') ||
    !owner ||
    mounts === undefined ||
    extra !== undefined ||
    !status ||
    !startedAt
  )
    throw Error('Unexpected container response')
  const digest = imageDigest(profile, image)
  const since: unknown = startedAt && JSON.parse(startedAt)
  const started =
    typeof since === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(since) &&
    Date.parse(since) > 0
  const neverStarted = since === '0001-01-01T00:00:00Z'
  if (!(
    (status === 'running' && running === 'true' && started) ||
    ((status === 'exited' || status === 'stopped') && running === 'false' && started) ||
    (status === 'created' && running === 'false' && neverStarted)
  ))
    throw Error('Uncertain container state')
  return {
    status,
    startedAt: typeof since === 'string' ? since : undefined,
    started,
    neverStarted,
    id,
    name: name.replace(/^\//, ''),
    digest,
    owner,
    mounts,
    running: running === 'true',
    healthy: running === 'true' && (!health || health === 'healthy'),
  }
}
async function container(profile: SingleProfile | Compose, run: Invoke, name: string) {
  const engine = profile.kind === 'podman' ? 'podman' : 'docker'
  const health =
    engine === 'docker'
      ? '{{if (index .State "Health")}}{{.State.Health.Status}}{{end}}'
      : '{{if .State.Health}}{{.State.Health.Status}}{{end}}'
  const owner =
    profile.kind === 'compose'
      ? '{{index .Config.Labels "com.docker.compose.project"}}/{{index .Config.Labels "com.docker.compose.service"}}'
      : '{{index .Config.Labels "io.vibeone.profile"}}'
  const format = [
    '{{.Id}}',
    '{{.Name}}',
    '{{.Config.Image}}',
    '{{.State.Running}}',
    owner,
    health,
    '{{len .Mounts}}',
    '{{.State.Status}}',
    '{{json .State.StartedAt}}',
  ].join('|')
  return readContainer(
    await run(engine, ['container', 'inspect', '--format', format, name]),
    profile,
  )
}
async function staged(p: ImageProfile, run: Invoke, digest: string) {
  const image = ref(p, digest)
  const matches: unknown = JSON.parse(
    await run(p.kind === 'podman' ? 'podman' : 'docker', [
      'image',
      'inspect',
      '--format',
      '{{json .RepoDigests}}',
      image,
    ]),
  )
  if (!Array.isArray(matches) || !matches.includes(image)) throw Error('Version not staged locally')
  return { digest }
}
export function containerSlots(p: SingleProfile, binding: string, run: Invoke) {
  const standby = p.name + '-vo-previous',
    stage = p.name + '-vo-next'
  const send = (args: string[], signal?: AbortSignal) =>
    run(p.kind, ['container', ...args], { signal, seconds: 30 })
  async function managed(name: string, ref = name) {
    const info = await container(p, run, ref)
    if (info.owner !== binding || info.name !== name || info.mounts !== '0')
      throw Error('Unmanaged or stateful container')
    return info
  }
  async function locate(name: string) {
    if (name !== p.name && name !== stage && name !== standby) throw Error('Unknown slot')
    const id = await send([
      'ls',
      '--all',
      '--no-trunc',
      '--filter',
      'name=^/?' + name + '$',
      '--format',
      '{{.ID}}',
    ])
    if (!id) return
    if (!containerId.test(id)) throw Error('Ambiguous container identity')
    const row = await managed(name, id)
    if (id !== row.id) throw Error('Slot changed during inspection')
    return row
  }
  return { stage, standby, managed, locate, send }
}
function standalone(p: SingleProfile, binding: string, run: Invoke): Driver {
  const { stage, standby, managed, locate, send } = containerSlots(p, binding, run)
  async function read(): Promise<Snapshot> {
    const state = await managed(p.name)
    if (state.running) {
      const port = await run(p.kind, ['port', state.id, p.containerPort + '/tcp'])
      if (port !== '127.0.0.1:' + p.port) throw Error('Port mapping changed')
    }
    const { healthy } = await probe(p.port, p.probe)
    return {
      current: { digest: state.digest },
      identity: hash(state.id),
      started: state.started,
      healthy: state.started && state.status === 'running' && state.healthy && healthy,
    }
  }
  async function optional(name: string) {
    const row = await locate(name)
    if (row?.running) throw Error('Standby slot unavailable')
    return row
  }
  return {
    read,
    async candidate(digest) {
      if (await optional(stage)) throw Error('Review unfinished staging')
      await optional(standby)
      return staged(p, run, digest)
    },
    async parked(digest, identity) {
      const row = await locate(standby)
      return !!row && row.neverStarted && row.digest === digest && hash(row.id) === identity
    },
    async apply(previous, next, signal, checkpoint) {
      if (!checkpoint) throw new Unchanged('A durable journal is required')
      await staged(p, run, next.digest)
      const old = await optional(standby)
      const prior = await managed(p.name)
      if (hash(prior.id) !== previous.identity) throw Error('Container identity changed')
      assertSnapshot(previous, await read(), signal)
      const id = await run(p.kind, createArguments(p, binding, next.digest, stage), {
        signal,
        seconds: 30,
      })
      const created = await managed(stage)
      if (id !== created.id || !created.neverStarted || created.digest !== next.digest)
        throw Error('Staging failed')
      const identity = hash(id)
      checkpoint('staged', identity)
      signal.throwIfAborted()
      if (old) await send(['rm', old.id], signal)
      if (prior.running) await send(['stop', '--time', '6', prior.id], signal)
      await send(['rename', prior.id, standby], signal)
      await send(['rename', id, p.name], signal)
      signal.throwIfAborted()
      checkpoint('starting', identity)
      await send(['start', id], signal)
    },
  }
}
function compose(p: Compose, run: Invoke, seconds: number): Driver {
  async function read(): Promise<Snapshot> {
    const base = await fileIdentity(p.file)
    await checkedText(p.file, p.checksum)
    const before = await fileIdentity(p.override)
    const id = await run('docker', [...composeArgs(p), 'ps', '--all', '--quiet', p.name])
    if (!containerId.test(id)) throw Error('Expected one service container')
    const state = await container(p, run, id)
    if (state.id !== id || state.owner !== p.project + '/' + p.name)
      throw Error('Unexpected project or service')
    if ((await checkedText(p.override)) !== composeOverride(p, state.digest))
      throw Error('Override drift')
    const status = await probe(p.port, p.probe)
    if (before !== (await fileIdentity(p.override)) || base !== (await fileIdentity(p.file)))
      throw Error('Compose inputs changed during inspection')
    return {
      current: { digest: state.digest },
      identity: hash(id + before),
      started: state.started,
      compose: {
        baseline: hash(
          JSON.stringify([
            id,
            state.name,
            state.startedAt,
            state.owner,
            state.digest,
            base,
            p.checksum,
          ]),
        ),
        override: before,
        base,
      },
      healthy: state.healthy && status.healthy,
    }
  }
  return {
    read,
    candidate: (digest) => staged(p, run, digest),
    async apply(previous, next, signal, checkpoint) {
      if (!checkpoint || !previous.compose)
        throw new Unchanged('A durable Compose journal is required')
      await staged(p, run, next.digest)
      const current = await read()
      assertSnapshot(previous, current, signal)
      if (current.compose?.baseline !== previous.compose.baseline) throw new Unchanged()
      checkpoint('replacing', previous.compose.baseline)
      signal.throwIfAborted()
      await replaceFile(
        p.override,
        composeOverride(p, previous.current.digest),
        composeOverride(p, next.digest),
      )
      await checkedText(p.file, p.checksum)
      const replacement = await fileIdentity(p.override)
      if (
        (await checkedText(p.override)) !== composeOverride(p, next.digest) ||
        replacement !== (await fileIdentity(p.override)) ||
        previous.compose.base !== (await fileIdentity(p.file))
      )
        throw Error('Compose inputs changed before submission')
      signal.throwIfAborted()
      checkpoint('submitting', replacement)
      await run(
        'docker',
        [
          ...composeArgs(p),
          'up',
          '--detach',
          '--no-build',
          '--no-deps',
          '--pull',
          'never',
          '--wait',
          '--wait-timeout',
          String(seconds),
          p.name,
        ],
        { signal, seconds: seconds + 15 },
      )
    },
  }
}
function swarm(p: Swarm, run: Invoke): Driver {
  async function read(): Promise<Snapshot> {
    const format = [
      '{{.ID}}',
      '{{.Version.Index}}',
      '{{.Spec.Name}}',
      '{{.Spec.Mode.Replicated.Replicas}}',
      '{{.Spec.TaskTemplate.ContainerSpec.Image}}',
      '{{if .UpdateStatus}}{{.UpdateStatus.State}}{{end}}',
      '{{index .Spec.Labels "io.vibeone.managed"}}',
    ].join('|')
    const data = await run('docker', ['service', 'inspect', '--format', format, p.serviceId])
    const [id, version, name, count, image, state, owner, extra] = data.split('|')
    if (
      id !== p.serviceId ||
      !/^\d+$/.test(version ?? '') ||
      name !== p.name ||
      !image ||
      owner !== p.name ||
      !count ||
      !/^[1-9][0-9]*$/.test(count) ||
      extra !== undefined
    )
      throw Error('Unexpected replicated service')
    const digest = imageDigest(p, image)
    const tasks = await run('docker', [
      'service',
      'ps',
      '--no-trunc',
      '--filter',
      'desired-state=running',
      '--format',
      '{{.Image}}|{{.CurrentState}}',
      id,
    ])
    const rows = tasks.split('\n')
    const ready =
      (!state || state === 'completed' || state === 'rollback_completed') &&
      rows.length === Number(count) &&
      rows.every((row) => row.startsWith(image + '|Running '))
    const status = await probe(p.port, p.probe)
    return {
      current: { digest },
      identity: hash(id + ':' + version),
      healthy: ready && status.healthy,
    }
  }
  return {
    read,
    candidate: (digest) => staged(p, run, digest),
    async apply(previous, next, signal) {
      await staged(p, run, next.digest)
      assertSnapshot(previous, await read(), signal)
      await run(
        'docker',
        [
          'service',
          'update',
          '--detach=true',
          '--no-resolve-image',
          '--image',
          ref(p, next.digest),
          p.serviceId,
        ],
        { signal, seconds: 45 },
      )
    },
  }
}
export function containerDriver(
  profile: ImageProfile,
  binding: string,
  seconds: number,
  run: Invoke = invoke,
): Driver {
  switch (profile.kind) {
    case 'docker':
    case 'podman':
      return standalone(profile, binding, run)
    case 'compose':
      return compose(profile, run, seconds)
    case 'swarm':
      return swarm(profile, run)
  }
}
