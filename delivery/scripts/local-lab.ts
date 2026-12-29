import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const host = '127.0.0.1'
export function localLab() {
  const scratch = mkdtempSync(join(tmpdir(), 'vibeone-lab-'))
  const env = { PATH: process.env.PATH, HOME: scratch, LANG: 'C' }
  const children: ChildProcess[] = []
  const services = new Set<Server>()
  let interrupted = false
  function interrupt() {
    interrupted = true
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  function save(name: string, data: string) {
    writeFileSync(join(scratch, name), data, { mode: 0o600, flag: 'wx' })
  }
  async function reserve(server = createServer()) {
    services.add(server)
    server.listen(0, host)
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    return {
      socket: host + ':' + address.port,
      port: address.port,
      release: async () => {
        server.close()
        server.closeAllConnections()
        await once(server, 'close')
        services.delete(server)
      },
    }
  }
  async function launch(name: string, args: string[], onErrorOutput?: (part: string) => void) {
    const child = spawn(name, args, {
      env,
      cwd: scratch,
      stdio: ['ignore', 'ignore', onErrorOutput ? 'pipe' : 'inherit'],
    })
    if (onErrorOutput) child.stderr?.setEncoding('utf8').on('data', onErrorOutput)
    children.push(child)
    await once(child, 'spawn')
    return child
  }
  async function until(label: string, probe: () => Promise<boolean> | boolean) {
    const end = Date.now() + 45_000
    while (Date.now() < end) {
      if (
        interrupted ||
        children.some((c) => !c.killed && (c.exitCode !== null || c.signalCode !== null))
      )
        throw Error('Monitoring lab interrupted or process exited')
      if (await probe()) return
      await delay(250)
    }
    throw Error('Timed out waiting for ' + label)
  }
  async function stop(child: ChildProcess) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    const done = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    try {
      await done
    } finally {
      clearTimeout(timer)
    }
  }
  async function close() {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    await Promise.allSettled(children.map(stop))
    for (const server of services) {
      server.closeAllConnections()
      server.close()
    }
    rmSync(scratch, { recursive: true, force: true })
  }
  return { host, scratch, env, reserve, save, launch, until, stop, close }
}
