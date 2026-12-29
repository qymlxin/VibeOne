import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statfsSync,
  type BigIntStats,
} from 'node:fs'
import { join } from 'node:path'
import { runtimeReport, storageReport } from './support-report.ts'

type Status =
  | { state: 'missing' | 'unsafe' | 'unreadable'; info?: never }
  | { state: 'private' | 'shared' | 'unchecked'; info: BigIntStats }

export function inspect(path: string, kind: 'file' | 'directory' = 'file'): Status {
  try {
    const info = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (!info) return { state: 'missing' }
    if (kind === 'directory' ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n)
      return { state: 'unsafe' }
    return {
      state: process.platform === 'win32' ? 'unchecked' : info.mode & 0o077n ? 'shared' : 'private',
      info,
    }
  } catch {
    return { state: 'unreadable' }
  }
}

export function localDirectory(path: string) {
  const dir = inspect(path, 'directory')
  if (!dir.info) throw Error('Expected a local directory')
  return realpathSync(path)
}

export function sameFile(a: BigIntStats, b: BigIntStats | undefined) {
  return !!b && a.dev === b.dev && a.ino === b.ino
}
export function unchanged(a: BigIntStats, b: BigIntStats | undefined) {
  return (
    !!b && sameFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
  )
}

// Bound the actual read as well as its initial size. Never follow an input file link.
export function readBounded(path: string, info: BigIntStats, limit: number) {
  if (info.size > limit) throw Error('File too large')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = () => fstatSync(fd, { bigint: true })
    if (!unchanged(info, stat())) throw Error('Input changed')
    const buf = Buffer.alloc(Number(info.size) + 1)
    let cursor = 0
    while (cursor < buf.length) {
      const n = readSync(fd, buf, cursor, buf.length - cursor, null)
      if (n === 0) break
      cursor += n
    }
    if (
      cursor !== Number(info.size) ||
      !unchanged(info, stat()) ||
      !unchanged(info, inspect(path).info)
    )
      throw Error('Input changed')
    return buf.subarray(0, cursor)
  } finally {
    closeSync(fd)
  }
}

function space(path: string) {
  try {
    const stat = statfsSync(path, { bigint: true })
    const mib = (stat.bavail * stat.bsize) / 1048576n
    if (mib < 0n) return 'unknown'
    return mib < 256n
      ? 'below256MiB'
      : mib < 1024n
        ? 'below1GiB'
        : mib < 10240n
          ? 'below10GiB'
          : 'atLeast10GiB'
  } catch {
    return 'unknown'
  }
}

export function storage(directory: string) {
  const instance = inspect(directory, 'directory')
  if (!instance.info) throw Error('Instance directory unavailable')
  const dataPath = join(directory, 'data')
  const data = inspect(dataPath, 'directory')
  return storageReport.parse({
    instance: instance.state,
    settings: inspect(join(directory, 'project.json')).state,
    credentials: inspect(join(directory, 'secrets'), 'directory').state,
    data: data.state,
    database: data.info ? inspect(join(dataPath, 'delivery.sqlite')).state : data.state,
    available: data.info ? space(dataPath) : 'unknown',
  })
}

export function runtime() {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const { platform, arch, versions } = process
  return runtimeReport.parse({
    package: version,
    node: versions.node,
    sqlite: versions.sqlite,
    platform: ['linux', 'darwin', 'win32'].includes(platform) ? platform : 'other',
    architecture: ['x64', 'arm64'].includes(arch) ? arch : 'other',
  })
}
