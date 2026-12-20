import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid execution directory settings')
}

export function within(base: string, path: string) {
  const rel = relative(base, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

function digest(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export function directoryId(path: string) {
  const stat = lstatSync(path, { bigint: true })
  requireValid(stat.isDirectory() && realpathSync(path) === path)
  return `${stat.dev}:${stat.ino}`
}

// Check the handle as well as the name. Bound the read even if the underlying
// file grows during an operator update. Never log bytes, filenames or OS errors.
export function privateFile(path: string, limit: number) {
  const info = lstatSync(path, { bigint: true })
  requireValid(info.isFile() && info.nlink === 1n && info.size > 0n && info.size <= limit)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd, { bigint: true })
    requireValid(
      file.dev === info.dev && file.ino === info.ino && file.nlink === 1n && file.isFile(),
    )
    if (process.getuid)
      requireValid(file.uid === BigInt(process.getuid()) && (file.mode & 0o077n) === 0n)
    const bytes = Buffer.alloc(Number(info.size) + 1)
    const n = readSync(fd, bytes)
    const end = fstatSync(fd, { bigint: true })
    requireValid(BigInt(n) === info.size && end.size === info.size && end.ctimeNs === info.ctimeNs)
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n))
    return {
      text,
      identity: digest([String(info.dev), String(info.ino), String(info.ctimeNs), text]),
    }
  } finally {
    closeSync(fd)
  }
}

function readPolicy(file: string, state: string) {
  requireValid(isAbsolute(file) && file === resolve(file))
  const path = realpathSync(file)
  requireValid(!within(state, path))
  return { path, ...privateFile(file, 64 * 1024) }
}

// Resolve once from private operator settings. A change while running revokes
// this snapshot. It can never turn a mapped conversation into a default one.
export function sessionRoots(
  workspace: string,
  state: string,
  file: string | undefined,
  inspect: (path: string) => void,
) {
  const roots = new Map<string, { path: string; identity: string }>()
  const source = file === undefined ? undefined : readPolicy(file, state)
  const entries: unknown = source ? JSON.parse(source.text) : []
  requireValid(Array.isArray(entries) && entries.length <= 32)
  function add(id: string, input: string) {
    requireValid(
      !roots.has(id) &&
        isAbsolute(input) &&
        input === resolve(input) &&
        lstatSync(input).isDirectory(),
    )
    const path = realpathSync(input)
    const identity = directoryId(path)
    requireValid(
      !within(path, state) && !within(state, path) && (!source || !within(path, source.path)),
    )
    for (const other of roots.values()) {
      requireValid(
        identity !== other.identity && !within(path, other.path) && !within(other.path, path),
      )
    }
    roots.set(id, { path, identity })
  }
  add('', workspace)
  for (const entry of entries) {
    requireValid(Array.isArray(entry) && entry.length === 2)
    const [id, path] = entry
    requireValid(typeof id === 'string' && uuid.test(id) && typeof path === 'string')
    add(id.toLowerCase(), path)
  }
  for (const root of roots.values()) inspect(root.path)
  return (sessionId: string) => {
    requireValid(uuid.test(sessionId))
    const { path, identity } = roots.get(sessionId.toLowerCase()) ?? roots.get('')!
    return {
      path,
      fingerprint: digest([path, identity]),
      verify() {
        if (source && file !== undefined)
          requireValid(
            realpathSync(file) === source.path &&
              privateFile(file, 64 * 1024).identity === source.identity,
          )
        requireValid(directoryId(path) === identity)
      },
    }
  }
}

// This write-once pin is shared by every agent and survives a context reset.
// Retain the SDK's separate per-agent continuation index for existing installs.
export function pinRoot(state: string, scope: string[], fingerprint: string) {
  const path = join(state, 'root-' + digest(scope))
  try {
    writeFileSync(path, fingerprint, { mode: 0o600, flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const verify = () => requireValid(privateFile(path, 64).text === fingerprint)
  verify()
  return verify
}
