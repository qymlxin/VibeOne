import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  buildTemplate,
  checkTraffic,
  sameTraffic,
  toRouteFile,
  unwrapTemplate,
} from '../../../packages/contracts/gateway-rules.ts'
import type { GateProfile, HostDestination } from './profile.ts'
import { stagedTraffic } from './gateway.ts'
import { packBundle } from './bundles.ts'

export async function exportTraffic(spec: HostDestination, profile: GateProfile, digest: string) {
  const version = await stagedTraffic(profile, digest)
  const file = version.routes ? { routes: version.routes } : { traffic: version.traffic }
  return buildTemplate(spec, profile, file, version.digest)
}

async function localJson(file: string): Promise<unknown> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const status = await handle.stat()
    if (
      !status.isFile() ||
      status.nlink !== 1 ||
      status.size > 65536 ||
      !(await lstat(file)).isFile()
    )
      throw Error('Expected a small regular file')
    const bytes = Buffer.alloc(status.size + 1)
    let n = 0
    while (n < bytes.length) {
      const { bytesRead } = await handle.read(bytes, n, bytes.length - n, null)
      if (!bytesRead) break
      n += bytesRead
    }
    if (n !== status.size) throw Error('Input changed during read')
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n)))
  } finally {
    await handle.close()
  }
}

// CI packages only the validated route document. Never include an operator's
// template, a receiver profile, host directories or unrelated adjacent files.
export async function packTraffic(template: string, candidate: string, output: string) {
  const reference = unwrapTemplate(await localJson(template))
  const rows = checkTraffic(reference.paths, await localJson(candidate))
  if (reference.digest && rows.every((row, i) => sameTraffic(row, reference.paths[i]!)))
    throw Error('The candidate is unchanged')
  const staging = await mkdtemp(join(tmpdir(), 'vo-traffic-'))
  try {
    const base = join(staging, 'routes')
    await mkdir(base, { mode: 0o700 })
    await writeFile(
      join(base, reference.target.name + '.json'),
      JSON.stringify(toRouteFile(rows), null, 2) + '\n',
      { mode: 0o600, flag: 'wx' },
    )
    return await packBundle(staging, output)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
