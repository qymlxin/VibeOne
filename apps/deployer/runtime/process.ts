import { readlink, rename, symlink, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { validDigest } from '../../../packages/contracts/images.ts'
import { supervisor } from './supervisor.ts'
import { verifyBundle } from './bundles.ts'
import {
  assertSnapshot,
  fileIdentity,
  probe,
  invoke,
  type Driver,
  type Invoke,
} from './platform.ts'
import type { ProcessProfile } from './profile.ts'

export function processDriver(profile: ProcessProfile, run: Invoke = invoke): Driver {
  const { name, home, kind } = profile
  const releases = join(home, 'releases'),
    link = join(home, 'current'),
    service = name + '.service'
  const controller = profile.kind === 'supervisor' ? supervisor(profile, run) : undefined
  async function online() {
    if (controller) return controller.online()
    if (kind === 'systemd')
      return (await run('systemctl', ['--user', 'is-active', service])) === 'active'
    const list: unknown = JSON.parse(await run('pm2', ['jlist']))
    if (!Array.isArray(list)) return false
    const instances = list.filter((row) => row?.name === name)
    return (
      instances.length > 0 &&
      instances.every((row) => row.pm2_env?.status === 'online' && row.pid > 0)
    )
  }
  async function read() {
    const before = await fileIdentity(link),
      where = await readlink(link)
    const digest = 'sha256:' + where.slice('releases/'.length)
    if (!validDigest(digest) || where !== 'releases/' + digest.slice(7))
      throw Error('Unmanaged release link')
    await verifyBundle(releases, digest)
    const [active, status] = await Promise.all([
      online().catch(() => false),
      probe(profile.port, profile.probe),
    ])
    const identity = await fileIdentity(link)
    if (identity !== before) throw Error('Release changed during observation')
    return {
      identity,
      current: { digest },
      healthy: active && status.healthy && status.release === digest,
    }
  }
  return {
    read,
    async candidate(digest) {
      await verifyBundle(releases, digest)
      return { digest }
    },
    async apply(previous, next, signal) {
      await verifyBundle(releases, next.digest)
      const temp = join(home, '.current-' + randomUUID())
      await symlink('releases/' + next.digest.slice(7), temp)
      try {
        assertSnapshot(previous, await read(), signal)
        await rename(temp, link)
      } finally {
        await unlink(temp).catch(() => {})
      }
      if (controller) await controller.restart(signal)
      else if (kind === 'systemd')
        await run('systemctl', ['--user', 'restart', service], { signal, seconds: 60 })
      else await run('pm2', ['reload', name], { signal, seconds: 60 })
    },
  }
}
