import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { prepareHostProxy } from '../packages/contracts/host-proxy.ts'
import { hostService, invalidHost, type HostInput } from '../packages/contracts/host-values.ts'
import type { Output } from '../packages/contracts/install-values.ts'

const usage =
  'Use host:install (prepare|check) --dir DIRECTORY --name NAME --hostname FQDN --port PORT --service systemd|pm2 --node local|system [--proxy nginx|traefik]'
function selection() {
  const {
    values: v,
    tokens,
    positionals,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      dir: { type: 'string' },
      name: { type: 'string' },
      hostname: { type: 'string' },
      port: { type: 'string' },
      service: { type: 'string' },
      node: { type: 'string' },
      proxy: { type: 'string' },
    },
  })
  const mode = positionals[0]
  if (
    positionals.length !== 1 ||
    (mode !== 'prepare' && mode !== 'check') ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(v).length ||
    !v.dir?.trim() ||
    !v.hostname ||
    !v.name ||
    !v.port ||
    (v.service !== 'systemd' && v.service !== 'pm2') ||
    (v.proxy !== undefined && v.proxy !== 'nginx' && v.proxy !== 'traefik') ||
    (v.node !== 'local' && v.node !== 'system')
  )
    throw Error()
  const data: HostInput = {
    release: v.name,
    hostname: v.hostname,
    port: v.port,
    kind: v.service,
    node: v.node,
  }
  if (invalidHost(data)) throw Error()
  const outputs: Output[] = [hostService(data)]
  if (v.proxy)
    outputs.push(
      prepareHostProxy({ proxy: v.proxy, release: v.name, hostname: v.hostname, port: v.port }),
    )
  return { mode, dir: resolve(v.dir), outputs }
}

function exact(path: string, expected: string) {
  if (!lstatSync(path).isFile()) throw Error()
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    const data = Buffer.from(expected)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== data.length) throw Error()
    const seen = Buffer.alloc(data.length + 1)
    let offset = 0
    while (offset < seen.length) {
      const n = readSync(fd, seen, offset, seen.length - offset, null)
      if (!n) break
      offset += n
    }
    if (offset !== data.length || !data.equals(seen.subarray(0, offset))) throw Error()
  } finally {
    closeSync(fd)
  }
}

let failure = usage
try {
  const { mode, dir, outputs } = selection()
  if (mode === 'prepare') {
    failure =
      'Cannot prepare host files. Choose a new directory in a private parent. Discard any partial output.'
    mkdirSync(dir, { mode: 0o700 })
    for (const out of outputs)
      writeFileSync(join(dir, out.file), out.content, { flag: 'wx', mode: 0o600 })
  }
  failure = 'Host file missing or different from the requested settings. Review each selected file.'
  if (!lstatSync(dir).isDirectory()) throw Error()
  for (const out of outputs) exact(join(dir, out.file), out.content)
  for (const out of outputs) console.log('Verified', out.file)
  console.log('Only selected file contents were checked. No service or route was changed.')
} catch {
  console.error(failure)
  process.exitCode = 1
}
