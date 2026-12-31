import { spawn, spawnSync } from 'node:child_process'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { get } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { origin, ownerHeaders, projectId } from './access.mjs'

const address = '127.0.0.1:4331'
const validToken = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const unavailable = () => Error('offline')
function requireValid(ok) {
  if (!ok) throw unavailable()
}

export function privateDirectory(path, create = false) {
  if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
  const info = lstatSync(path)
  requireValid(
    info.isDirectory() &&
      info.uid === process.getuid() &&
      (info.mode & 0o7777) === 0o700 &&
      realpathSync(path) === path,
  )
  return path
}

// Resolve only the packaged runtime and the explicit OS home. Rust owns all
// persistent credentials, configuration and database contents.
export function prepare(home, resource, init = spawnSync) {
  requireValid(isAbsolute(home) && isAbsolute(resource))
  home = realpathSync(home)
  requireValid(home !== '/' && lstatSync(home).isDirectory() && realpathSync(resource) === resource)
  const host = join(resource, 'vibeone-local')
  const web = join(resource, 'web')
  const info = lstatSync(host)
  requireValid(info.isFile() && info.nlink === 1 && !(info.mode & 0o022) && !!(info.mode & 0o111))
  requireValid(lstatSync(web).isDirectory() && lstatSync(join(web, 'index.html')).isFile())
  const data = join(home, 'VibeOne-personal-v1')
  if (!lstatSync(data, { throwIfNoEntry: false })) {
    const result = init(host, ['init', data], {
      env: {},
      cwd: resource,
      stdio: 'ignore',
      timeout: 8000,
      killSignal: 'SIGKILL',
    })
    requireValid(!result.error && result.status === 0)
  }
  privateDirectory(data)
  const profile = privateDirectory(join(data, 'desktop-quick'), true)
  return { data, home, host, web, profile, resource }
}

async function readProfile(owner, request) {
  const response = await new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: 4331,
        path: '/v1/me',
        agent: false,
        headers: { Authorization: 'Bearer ' + owner, Origin: origin },
        signal: AbortSignal.timeout(8000),
      },
      resolve,
    )
    req.once('error', reject)
  })
  if (response.statusCode !== 200) {
    response.destroy()
    throw unavailable()
  }
  const parts = []
  let size = 0
  for await (const part of response) {
    size += part.length
    requireValid(size <= 1024 * 1024)
    parts.push(part)
  }
  const profile = JSON.parse(Buffer.concat(parts).toString('utf8'))
  requireValid(
    profile.host === 'local' && profile.user.id === 'owner' && profile.personalProjects === true,
  )
  requireValid(profile.projects[0].id === 'VO')
  const seen = new Set()
  return profile.projects.map(({ id, name, role }) => {
    requireValid(projectId(id) && !seen.has(id) && role === 'admin')
    requireValid(
      typeof name === 'string' &&
        name.trim() &&
        name.length <= 240 &&
        !/[\x00-\x1f\x7f]/.test(name),
    )
    seen.add(id)
    return { id, name }
  })
}

// The first message can only come from this child after the listener is bound.
// Keep a single outstanding request. Never accept a stream from another origin,
// retry a failed grant, or log message text, process output or system errors.
export async function launchHost(
  { host, web, data, resource },
  lost,
  { start = spawn, request = get, timeout = 8000 } = {},
) {
  const child = start(host, ['serve', data, '--desktop'], {
    cwd: resource,
    env: { CHAT_LISTEN: address, CHAT_WEB: web },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let owner, pending, stopping
  let failed = false
  let buffer = Buffer.alloc(0)
  const alive = () => !!owner && !failed && child.exitCode === null && child.signalCode === null
  function release() {
    const entry = pending
    pending = undefined
    clearTimeout(entry?.timer)
    return entry
  }
  function invalidate() {
    owner = undefined
    release()?.reject(unavailable())
    if (!child.stdin.destroyed) child.stdin.end()
  }
  function fail() {
    if (failed || stopping) return
    failed = true
    const active = !!owner
    invalidate()
    if (active) lost()
  }
  const closed = new Promise((resolve) =>
    child.once('close', () => {
      fail()
      resolve()
    }),
  )
  function stop() {
    if (!stopping) {
      const terminate = setTimeout(() => child.kill('SIGTERM'), 3000)
      const kill = setTimeout(() => child.kill('SIGKILL'), 5000)
      stopping = closed.finally(() => {
        clearTimeout(terminate)
        clearTimeout(kill)
      })
      invalidate()
    }
    return stopping
  }
  function exchange(type, message) {
    if (pending || failed || stopping || (message && !alive())) return Promise.reject(unavailable())
    return new Promise((resolve, reject) => {
      pending = { type, resolve, reject, timer: setTimeout(fail, timeout) }
      if (message) {
        try {
          child.stdin.write(JSON.stringify(message) + '\n')
        } catch {
          fail()
        }
      }
    })
  }
  child.once('error', fail)
  child.once('exit', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  child.stdout.once('end', fail)
  child.stdout.on('data', (chunk) => {
    if (!pending || buffer.length + chunk.length > 1025) return fail()
    buffer = Buffer.concat([buffer, chunk])
    const n = buffer.indexOf(10)
    if (n === -1) return
    if (n !== buffer.length - 1) return fail()
    try {
      const reply = JSON.parse(buffer.subarray(0, n).toString('utf8'))
      buffer = Buffer.alloc(0)
      const fields = Object.keys(reply).length
      if (
        reply.type === 'error' &&
        pending.type === 'enabled' &&
        fields === 2 &&
        ['project', 'invalid', 'busy'].includes(reply.reason)
      )
        return release().reject(Error(reply.reason))
      requireValid(reply.type === pending.type)
      if (reply.type === 'ready') {
        requireValid(fields === 2 && validToken(reply.owner))
        owner = reply.owner
      } else if (reply.type === 'enabled') {
        requireValid(fields === 2 && validToken(reply.worker) && reply.worker !== owner)
      } else requireValid(reply.type === 'disabled' && fields === 1)
      release().resolve(reply.worker)
    } catch {
      fail()
    }
  })
  try {
    await exchange('ready')
    requireValid(alive())
  } catch {
    await stop()
    throw unavailable()
  }
  return {
    alive,
    stop,
    authorize(page, details) {
      return ownerHeaders(page, details, alive() ? owner : undefined)
    },
    async projects() {
      try {
        requireValid(alive())
        const projects = await readProfile(owner, request)
        requireValid(alive())
        return projects
      } catch {
        throw unavailable()
      }
    },
    enable: (project, engines) => exchange('enabled', { action: 'enable', project, engines }),
    disable: () => exchange('disabled', { action: 'disable' }),
  }
}

// Keep the app lock and Chromium metadata independent of Host selection.
// Do not migrate or copy local tool settings between different entry points.
function ownedDirectory(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
  const stat = lstatSync(path)
  requireValid(
    stat.isDirectory() &&
      stat.uid === process.getuid() &&
      !(stat.mode & 0o022) &&
      realpathSync(path) === path,
  )
  return path
}
function support(home) {
  requireValid(isAbsolute(home) && home !== '/' && home === realpathSync(home))
  const library = ownedDirectory(join(home, 'Library'))
  return ownedDirectory(join(library, 'Application Support'))
}
export function shellProfile(home) {
  return privateDirectory(join(support(home), 'VibeOne Desktop'), true)
}
export function toolProfile(home, target, config) {
  if (target.mode === 'remote') return ownedDirectory(join(support(home), 'VibeOne Connect'))
  if (target.mode === 'local') return config.profile
  requireValid(target.mode === 'web' && typeof target.keep === 'boolean')
  return target.keep
    ? privateDirectory(join(config.data, 'desktop-local'), true)
    : ownedDirectory(join(config.data, 'desktop'))
}
