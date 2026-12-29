import {
  closeSync,
  constants,
  createReadStream,
  createWriteStream,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { checkSnapshot, restore, snapshot } from '../apps/server/recovery.ts'

export type Mounts = {
  source: string
  archive: string
  target: string
  key: string
  memory: string
  scratch: string
}
const name = 'delivery.sqlite'
const keyLimit = 4096
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
class ClaimError extends Error {}
function reject(message: string): never {
  throw new ClaimError(message)
}
export function safeReason(reason: unknown) {
  if (reason instanceof ClaimError) return reason.message
  if (reason instanceof Error && 'code' in reason && reason.code === 'EEXIST')
    return 'Destination already exists. Inspect the previous job and use a fresh destination.'
  if (reason instanceof Error && 'code' in reason && reason.code === 'ENOSPC')
    return 'Insufficient storage. Review the scratch and destination volumes.'
  return 'Job failed. Check the mounts, snapshot integrity, independent proof and storage permissions.'
}
function directory(path: string) {
  if (!lstatSync(path).isDirectory()) reject('Expected a mounted directory without links.')
}
function sync(path: string) {
  const fd = openSync(path, readFlags)
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

// A subPath projection belongs to kubelet. Only this private regular copy in tmpfs
// is handed to the normal key reader. Never relax the owner-only signing policy.
function stageKey(projected: string, to: string) {
  const fd = openSync(projected, readFlags)
  const buf = Buffer.alloc(keyLimit + 1)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > keyLimit)
      reject('Expected a single bounded key projection.')
    let n = 0
    while (n < buf.length) {
      const count = readSync(fd, buf, n, buf.length - n, null)
      if (!count) break
      n += count
    }
    if (n !== info.size) reject('Key projection changed. Start a new job.')
    writeFileSync(to, buf.subarray(0, n), { flag: 'wx', mode: 0o600 })
  } finally {
    buf.fill(0)
    closeSync(fd)
  }
}
function stableSource(file: string) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (lstatSync(file + suffix, { throwIfNoEntry: false }))
      reject('Journal present. Stop all writers cleanly. Never delete database sidecars.')
  }
  const stat = lstatSync(file, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n || stat.size === 0n)
    reject('Expected a single regular database after a clean shutdown.')
  return stat
}
async function copyOffline(data: string, scratch: string) {
  directory(data)
  const file = join(data, name)
  const before = stableSource(file)
  const fd = openSync(file, readFlags)
  try {
    const opened = fstatSync(fd, { bigint: true })
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev)
      reject('Source changed during backup.')
    await pipeline(
      createReadStream(file, { fd, autoClose: false }),
      createWriteStream(join(scratch, name), { flags: 'wx', mode: 0o600 }),
    )
    const after = stableSource(file)
    if (
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.ctimeNs !== before.ctimeNs ||
      after.mtimeNs !== before.mtimeNs ||
      after.size !== before.size ||
      lstatSync(join(scratch, name), { bigint: true }).size !== before.size
    )
      reject('Source changed during backup.')
  } finally {
    closeSync(fd)
  }
}

function requireFresh(target: string, staging = false) {
  directory(target)
  for (const file of readdirSync(target)) {
    if (file === 'lost+found' && lstatSync(join(target, file)).isDirectory()) continue
    if (staging && file === '.vibeone-staging') continue
    reject('Restore requires a new empty claim. Inspect any previous work first.')
  }
}
async function publish(
  source: string,
  target: string,
  trust: { verifyKey: string; sha256: string },
) {
  requireFresh(target)
  // Reserve before restore awaits the first checksum. Another Job may otherwise
  // publish and remove its staging directory while this Job is still reading.
  const staging = join(target, '.vibeone-staging')
  mkdirSync(staging, { mode: 0o700 })
  const reservation = lstatSync(staging, { bigint: true })
  const ownsReservation = () => {
    const current = lstatSync(staging, { bigint: true, throwIfNoEntry: false })
    return current?.dev === reservation.dev && current.ino === reservation.ino
  }
  const output = join(staging, 'verified')
  let result: Awaited<ReturnType<typeof restore>>
  try {
    // A different process could have completed between requireFresh and mkdir.
    requireFresh(target, true)
    result = await restore(source, output, trust)
  } catch (error) {
    // Leave interrupted or replaced work for the operator. Never delete a tree.
    if (ownsReservation() && readdirSync(staging).length === 0) rmdirSync(staging)
    throw error
  }
  if (!ownsReservation() || readdirSync(staging).length !== 1)
    reject('Unexpected staging directory. Inspect the restore claim.')
  directory(output)
  const staged = join(output, name)
  const info = lstatSync(staged)
  if (!info.isFile() || info.nlink !== 1 || readdirSync(output).length !== 1)
    reject('Unexpected staged files. Inspect the restore claim.')
  sync(staged)
  requireFresh(target, true)
  linkSync(staged, join(target, name))
  sync(target)
  unlinkSync(staged)
  rmdirSync(output)
  rmdirSync(staging)
  sync(target)
  return result
}

export async function claimJob(paths: Mounts, args: string[]) {
  const [action, id, sha256] = args
  if (
    !id ||
    !/^[a-z0-9]([-a-z0-9]{0,30}[a-z0-9])?$/.test(id) ||
    !(action === 'backup'
      ? args.length === 2
      : (action === 'verify' || action === 'drill' || action === 'restore') &&
        args.length === 3 &&
        sha256 &&
        /^[0-9a-f]{64}$/.test(sha256))
  )
    reject('Invalid action, snapshot identifier or pinned SHA-256.')
  directory(paths.archive)
  directory(paths.memory)
  directory(paths.scratch)
  if (lstatSync(join(paths.archive, name), { throwIfNoEntry: false }))
    reject('Archive must be separate from service data.')
  const path = join(paths.archive, 'snapshot-' + id)
  const privateKeys = mkdtempSync(join(paths.memory, 'key-'))
  const key = join(privateKeys, 'ed25519.pem')
  try {
    stageKey(paths.key, key)
    if (action === 'backup') {
      const scratch = mkdtempSync(join(paths.scratch, 'offline-'))
      try {
        await copyOffline(paths.source, scratch)
        const meta = await snapshot(scratch, path, { signKey: key })
        for (const file of [name, 'manifest.sig', 'manifest.json']) sync(join(path, file))
        sync(path)
        sync(paths.archive)
        return { action, ...meta, signed: true }
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    }
    const trust = { verifyKey: key, sha256: sha256! }
    if (action === 'restore') {
      const recovered = await publish(path, paths.target, trust)
      return { action, sha256, signed: true, pinned: true, recovered }
    }
    return await checkSnapshot(path, action === 'verify' ? 'verify' : 'drill', {
      ...trust,
      scratch: paths.scratch,
    })
  } finally {
    rmSync(privateKeys, { recursive: true, force: true })
  }
}
