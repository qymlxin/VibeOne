import { fork } from 'node:child_process'
import {
  closeSync,
  constants,
  fchmodSync,
  fchownSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  type BigIntStats,
} from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../apps/server/config.ts'
import { files } from '../apps/server/instance.ts'
import { hashObject, secretValue, textFile } from './instance-files.ts'

export interface HostOwner {
  directory: string
  admin: number
  uid: number
  gid: number
}
const stat = (path: string) => lstatSync(path, { bigint: true })
const mode = (s: BigIntStats) => Number(s.mode & 0o7777n)
const inode = (s: BigIntStats) => [s.dev, s.ino].join(':')
const identity = (s: BigIntStats) =>
  [inode(s), s.uid, s.gid, s.mode, s.size, s.nlink, s.ctimeNs, s.mtimeNs].join(':')
const unsafe = () => Error('Unexpected Linux instance file, owner or permissions')
const changed = () => Error('Host access plan changed. Review a new plan before retrying')

function directory(path: string, owner: number, group: number, permissions: number) {
  const s = stat(path)
  if (
    !s.isDirectory() ||
    s.uid !== BigInt(owner) ||
    s.gid !== BigInt(group) ||
    mode(s) !== permissions
  )
    throw unsafe()
  return inode(s)
}
function regular(s: BigIntStats) {
  if (!s.isFile() || s.nlink !== 1n) throw unsafe()
}
function credential(path: string, host: HostOwner) {
  const s = stat(path)
  regular(s)
  if (
    s.uid !== BigInt(host.admin) ||
    ![0o400, 0o440, 0o600, 0o640].includes(mode(s)) ||
    ((mode(s) & 0o040) !== 0 && s.gid !== BigInt(host.gid))
  )
    throw unsafe()
  return s
}
function lockFile(path: string, host: HostOwner) {
  const s = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (!s) return
  regular(s)
  if (
    s.size !== 0n ||
    ![BigInt(host.uid), BigInt(host.admin)].includes(s.uid) ||
    ![0o600, 0o640, 0o644].includes(mode(s))
  )
    throw unsafe()
  return s
}
function inspect(host: HostOwner) {
  const { admin, uid, gid } = host
  const p = files(host.directory)
  if (realpathSync(p.dir) !== p.dir) throw unsafe()
  const dirs = [
    directory(p.dir, admin, gid, 0o750),
    directory(p.secrets, admin, gid, 0o750),
    directory(p.data, uid, gid, 0o700),
  ]
  const lease = join(p.data, 'service.lock.sqlite')
  const lock = lockFile(lease, host)
  const config = credential(p.config, host)
  const active = new Set<string>()
  const names = readdirSync(p.secrets).sort()
  const rows = names.map((name) => {
    if (!/^[A-Z][A-Z0-9_]{2,99}$/.test(name)) throw unsafe()
    const path = join(p.secrets, name)
    return { name, path, stat: credential(path, host) }
  })
  const allowed = new Set(names)
  const source = textFile(p.config, 8 * 1024 * 1024)
  try {
    loadConfig(JSON.parse(source), (name) => {
      if (!allowed.has(name)) throw unsafe()
      active.add(name)
      return secretValue(p.secrets, name)
    })
  } catch {
    throw Error('Check the instance configuration and mounted credentials before continuing')
  }
  const changes = [
    ...rows.map((row) => ({ ...row, read: active.has(row.name) })),
    { name: 'project.json', path: p.config, stat: config, read: true },
  ]
  const grant = changes.filter((row) => row.read && !(mode(row.stat) & 0o040))
  const revoke = changes.filter((row) => !row.read && mode(row.stat) & 0o040)
  const state = hashObject([
    host,
    dirs,
    source,
    changes.map((row) => [row.name, identity(row.stat), row.read]),
  ])
  const report = {
    activeCredentials: active.size,
    grantFiles: grant.length,
    revokeFiles: revoke.length,
    prepareLease:
      !lock || lock.uid !== BigInt(uid) || lock.gid !== BigInt(gid) || mode(lock) !== 0o600,
    approval: hashObject([state, lock ? identity(lock) : null]),
  }
  return { report, state, lease, lock, changes: [...revoke, ...grant] }
}

export function planHostAccess(host: HostOwner) {
  return inspect(host).report
}

function permissions(path: string, expected: BigIntStats, uid: number, gid: number, bits: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const actual = fstatSync(fd, { bigint: true })
    if (identity(actual) !== identity(expected)) throw changed()
    if (actual.uid !== BigInt(uid) || actual.gid !== BigInt(gid)) fchownSync(fd, uid, gid)
    fchmodSync(fd, bits)
    fsyncSync(fd)
    const after = stat(path)
    if (
      inode(after) !== inode(expected) ||
      mode(after) !== bits ||
      after.uid !== BigInt(uid) ||
      after.gid !== BigInt(gid)
    )
      throw changed()
  } finally {
    closeSync(fd)
  }
}

function underLease(host: HostOwner, path: string, run: () => void) {
  // Keep SQLite and all sidecar handling inside the service identity.
  const child = fork(new URL('./host-lease.ts', import.meta.url), [path], {
    uid: host.uid,
    gid: host.gid,
    execArgv: ['--experimental-strip-types'],
    env: {},
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  return new Promise<void>((resolve, reject) => {
    let done = false
    let failure: unknown
    const timer = setTimeout(() => child.kill(), 15000)
    child.once('message', (message) => {
      try {
        if (message !== 'locked') throw Error('Invalid service lease response')
        run()
        done = true
      } catch (error) {
        failure = error
      } finally {
        if (child.connected) child.disconnect()
      }
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (done && code === 0) resolve()
      else
        reject(
          failure ??
            Error('Stop the service and check the private service lease before applying access'),
        )
    })
  })
}

export async function applyHostAccess(host: HostOwner, approval: string) {
  const before = inspect(host)
  if (before.report.approval !== approval) throw changed()
  const { uid, gid, admin } = host
  // A first offline apply can leave the empty service lease owned by the administrator.
  if (before.lock && before.lock.uid !== BigInt(uid)) {
    permissions(before.lease, before.lock, uid, gid, 0o600)
  }
  await underLease(host, before.lease, () => {
    const current = inspect(host)
    if (
      current.state !== before.state ||
      !current.lock ||
      current.lock.uid !== BigInt(uid) ||
      (before.lock && inode(current.lock) !== inode(before.lock))
    )
      throw changed()
    if (current.report.prepareLease) permissions(current.lease, current.lock, uid, gid, 0o600)
    for (const row of current.changes) {
      const bits = (mode(row.stat) & 0o600) | (row.read ? 0o040 : 0)
      permissions(row.path, row.stat, admin, gid, bits)
    }
    const after = inspect(host)
    if (after.report.prepareLease || after.changes.length > 0) throw changed()
  })
  return { applied: true, granted: before.report.grantFiles, revoked: before.report.revokeFiles }
}
