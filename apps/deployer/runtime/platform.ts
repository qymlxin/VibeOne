import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { request } from 'node:http'
import { open, readFile, lstat, unlink, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { runtimeProbeMs, type RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import { hash } from './bundles.ts'
import { prefixHeader } from './forwarding.ts'

export type Snapshot = {
  current: RuntimeVersion
  identity: string
  healthy: boolean
  started?: boolean
  compose?: { baseline: string; override: string; base: string }
}
export type ContainerCheckpoint = (
  phase: 'staged' | 'starting' | 'replacing' | 'submitting',
  identity: string,
) => void
export interface Driver {
  read(signal?: AbortSignal): Promise<Snapshot>
  candidate(digest: string, signal?: AbortSignal): Promise<RuntimeVersion>
  preview?(
    digest: string,
    signal?: AbortSignal,
    expected?: string,
  ): Promise<{ previous: Snapshot; candidate: RuntimeVersion }>
  parked?(digest: string, identity: string): Promise<boolean>
  apply(
    previous: Snapshot,
    next: RuntimeVersion,
    signal: AbortSignal,
    checkpoint?: ContainerCheckpoint,
  ): Promise<void>
}
// Only throw after establishing that this attempt did not mutate the live target.
export class Unchanged extends Error {}
export type Program =
  'docker' | 'podman' | 'pm2' | 'systemctl' | 'nginx' | 'supervisorctl' | 'haproxy' | 'caddy'
export type Invoke = (
  program: Program,
  args: string[],
  options?: { seconds?: number; signal?: AbortSignal; input?: string },
) => Promise<string>
const exec = promisify(execFile)
export const invoke: Invoke = async (program, args, options = {}) => {
  const { signal, seconds = 8, input } = options
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
    'PM2_HOME',
    'DOCKER_CONFIG',
    'CONTAINERS_CONF',
    'REGISTRY_AUTH_FILE',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  env.LC_ALL = 'C'
  env.NO_COLOR = '1'
  const command = exec(program, args, {
    env,
    timeout: seconds * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: 4 * 1024 * 1024,
    signal,
    shell: false,
    encoding: 'utf8',
  })
  command.child.stdin?.on('error', () => {})
  command.child.stdin?.end(input)
  try {
    return (await command).stdout.trim()
  } catch {
    throw Error('Local manager operation unavailable')
  }
}
export function probe(
  port: number,
  path: string,
  host?: string,
  hostname = '127.0.0.1',
  signal?: AbortSignal,
  forwardedPrefix?: string,
): Promise<{ healthy: boolean; release?: string; route?: string; timedOut?: boolean }> {
  const deadline = AbortSignal.timeout(runtimeProbeMs)
  return new Promise((resolve) => {
    const req = request(
      {
        hostname,
        port,
        path,
        method: 'GET',
        headers: {
          ...(host ? { host } : {}),
          ...(forwardedPrefix ? { [prefixHeader]: forwardedPrefix } : {}),
          'cache-control': 'no-store',
        },
        agent: false,
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      },
      (res) => {
        const marker = res.headers['x-vibeone-release']
        const route = res.headers['x-vibeone-route']
        resolve({
          healthy: !!res.statusCode && res.statusCode >= 200 && res.statusCode < 300,
          release: typeof marker === 'string' ? marker : undefined,
          ...(typeof route === 'string' ? { route } : {}),
        })
        res.destroy()
      },
    )
    req.once('error', () =>
      resolve({ healthy: false, ...(deadline.aborted ? { timedOut: true } : {}) }),
    )
    req.end()
  })
}
export async function localSocket(home: string, file: string) {
  const dir = await lstat(home)
  const socket = await lstat(join(home, file))
  const uid = process.geteuid?.()
  if (
    !dir.isDirectory() ||
    dir.mode & 0o022 ||
    uid !== dir.uid ||
    !socket.isSocket() ||
    uid !== socket.uid ||
    socket.mode & 0o007
  )
    throw Error('Expected a private local management socket')
}
export async function checkedText(path: string, checksum?: string, signal?: AbortSignal) {
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024)
    throw Error('Expected a managed file')
  const bytes = await readFile(path, { signal })
  if (checksum && hash(bytes) !== checksum) throw Error('Unapproved file revision')
  return bytes.toString('utf8')
}
export async function replaceFile(file: string, expected: string, value: string) {
  const temp = join(dirname(file), '.vibeone-' + randomUUID() + '.tmp')
  const info = await lstat(file)
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(value)
      await handle.chmod(info.mode & 0o644)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if ((await checkedText(file)) !== expected) throw new Unchanged()
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
}
export async function fileIdentity(file: string) {
  const info = await lstat(file, { bigint: true })
  return hash([info.dev, info.ino, info.ctimeNs, info.size].join('.'))
}
export function assertSnapshot(expected: Snapshot, actual: Snapshot, signal: AbortSignal) {
  if (
    signal.aborted ||
    expected.identity !== actual.identity ||
    actual.current.digest !== expected.current.digest ||
    (expected.healthy && !actual.healthy)
  )
    throw new Unchanged()
}
