import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { limitedText } from '../../packages/contracts/http.ts'
import { workerPlan, workerAccess } from '../../packages/contracts/worker-setup.ts'
import { configured } from './sdk.ts'
import { SettingsError } from './settings.ts'
import { validateOptions, type WorkerOptions } from './worker.ts'

function readPlan(file: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size < 2 ||
      info.size > 4096 ||
      !lstatSync(file).isFile()
    )
      throw Error()
    const data = Buffer.alloc(info.size + 1)
    let bytes = 0
    while (bytes < data.length) {
      const n = readSync(fd, data, bytes, data.length - bytes, null)
      if (!n) break
      bytes += n
    }
    if (bytes !== info.size) throw Error()
    return workerPlan.parse(JSON.parse(data.toString('utf8', 0, bytes)))
  } finally {
    closeSync(fd)
  }
}

// The independent host settings select the server and credentials. A downloaded
// file can only constrain those settings. It can never supply a URL to fetch.
export function reviewWorker(options: WorkerOptions, file: string): WorkerOptions {
  let plan
  try {
    plan = readPlan(file)
  } catch {
    throw new SettingsError('Expected a reviewed worker JSON file.')
  }
  if (plan.demo) throw new SettingsError('Demo files cannot authorize a worker.')
  const engines = configured(options.keys)
  if (
    plan.project !== options.project ||
    plan.origin !== new URL(options.url).origin ||
    plan.engines.length !== engines.length ||
    !engines.every((e) => plan.engines.includes(e))
  )
    throw new SettingsError(
      'Worker plan mismatch. Verify project, origin and exact SDK selection independently.',
    )
  return { ...options, readOnly: plan.readOnly }
}

export async function checkAccess(options: WorkerOptions, signal: AbortSignal) {
  validateOptions(options)
  signal.throwIfAborted()
  const origin = new URL(options.url).origin
  const url = new URL('/api/runners/' + options.project + '/check', origin)
  let access
  try {
    const res = await fetch(url, {
      headers: { authorization: 'Bearer ' + options.token, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    })
    if (
      res.status !== 200 ||
      res.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json'
    ) {
      await res.body?.cancel()
      throw new SettingsError('Platform check failed. Verify the origin, project and runner token.')
    }
    access = workerAccess.parse(JSON.parse(await limitedText(res, 4096)))
  } catch (error) {
    if (error instanceof SettingsError) throw error
    throw new SettingsError('Platform check failed. Verify TLS, service version and connectivity.')
  }
  if (
    access.project !== options.project ||
    access.origin !== origin ||
    !configured(options.keys).every((e) => access.engines.includes(e)) ||
    (options.readOnly !== undefined && access.readOnly !== options.readOnly)
  )
    throw new SettingsError(
      'Platform policy mismatch. Review the current origin, project, SDKs and write policy.',
    )
  return { platform: 'verified', readOnly: access.readOnly }
}
