import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { configuration, digest } from '../apps/server/config.ts'
import { files } from '../apps/server/instance.ts'
import { acquireLease } from '../packages/contracts/lease.ts'

export type Settings = z.infer<typeof configuration>
export function folder(path: string, create = false) {
  if (create && !existsSync(path)) mkdirSync(path, { mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw Error('Expected a local directory')
  return path
}
export function textFile(path: string, limit: number) {
  const info = lstatSync(path)
  if (!info.isFile() || info.nlink !== 1 || info.size > limit)
    throw Error('Expected a bounded regular file without links')
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
}
export function jsonFile(path: string, limit = 262144) {
  try {
    return JSON.parse(textFile(path, limit)) as unknown
  } catch {
    throw Error('Invalid or missing local JSON file')
  }
}
export function instanceData(directory: string) {
  const paths = files(directory)
  for (const path of [paths.dir, paths.data, paths.secrets]) folder(path)
  const original = textFile(paths.config, 8 * 1024 * 1024)
  const config = configuration.safeParse(JSON.parse(original))
  if (!config.success) throw Error('Invalid project settings. Run instance:check first')
  return { paths, original, settings: config.data }
}
export function secretValue(directory: string, name: string) {
  try {
    const path = join(directory, name)
    const result = textFile(path, 32768).trim()
    if (!result || /[\r\n\0]/.test(result)) throw Error()
    return result
  } catch {
    throw Error('Invalid or missing private file ' + name)
  }
}
export function freshReference(directory: string, name: string) {
  for (let n = 0; n < 100; n++) {
    const next = n ? name + '_' + n : name
    if (!lstatSync(join(directory, next), { throwIfNoEntry: false })) return next
  }
  throw Error('Too many prior credential generations')
}
export function flushDir(path: string) {
  if (process.platform === 'win32') return
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
export function writeFresh(path: string, text: string) {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
export function replaceConfig(path: string, expected: string, text: string) {
  const parent = dirname(path),
    temp = join(parent, '.settings-' + randomUUID())
  writeFresh(temp, text)
  try {
    if (textFile(path, 8 * 1024 * 1024) !== expected)
      throw Error('Instance changed during activation')
    renameSync(temp, path)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
  flushDir(parent)
}
export function withOfflineInstance<T>(directory: string, run: () => T) {
  const data = folder(files(directory).data)
  let lease: ReturnType<typeof acquireLease>
  try {
    lease = acquireLease(join(data, 'service.lock.sqlite'))
  } catch {
    throw Error('Stop the active service or finish the ongoing operation before applying changes')
  }
  try {
    return run()
  } finally {
    lease.close()
  }
}
export const hashObject = (obj: unknown) => digest(JSON.stringify(obj))
