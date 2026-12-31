import { launchOrigin } from '../policy.mjs'

// Validate the spelling as well as the canonical origin. URL alone would
// silently normalize a password, dotted path, odd IPv4 literal or a backslash.
function server(value) {
  if (typeof value !== 'string' || value.length > 280) return null
  const match = /^(https?):\/\/([a-z0-9.-]+|\[[a-f0-9:]+\])(?::([1-9]\d{0,4}))?\/?$/i.exec(value)
  if (!match || Number(match[3]) > 65535) return null
  const host = match[2].toLowerCase()
  if (
    !host.startsWith('[') &&
    (host.length > 253 ||
      host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
  )
    return null
  try {
    const url = new URL(value)
    return url.hostname === host ? launchOrigin(url.origin) : null
  } catch {
    return null
  }
}

export function destination(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'mode'))
    return null
  const { mode } = value
  const count = Object.keys(value).length
  if (mode === 'local' && count === 1) return { mode }
  if (count !== 2) return null
  if (
    mode === 'web' &&
    Object.hasOwn(value, 'keep') &&
    (value.keep === '' || value.keep === 'KEEP')
  )
    return { mode, keep: value.keep === 'KEEP' }
  if (mode === 'remote' && Object.hasOwn(value, 'address')) {
    const origin = server(value.address)
    if (origin) return { mode, origin }
  }
  return null
}

// At most one workspace owns credentials, IPC and a child Host. Invalidate
// its callbacks before stopping it. Never hand the new workspace its handle.
export function connections(open, exit) {
  let active, pending, closing
  async function drain() {
    const previous = active
    active = undefined
    await previous?.workspace.stop()
  }
  async function replace(target, controller) {
    try {
      await drain()
    } catch {
      return { ok: false, reason: 'close' }
    }
    const { signal } = controller
    try {
      signal.throwIfAborted()
      const slot = { target }
      slot.workspace = await open(target, signal, (failed) => {
        if (active === slot) exit(failed)
        else controller.abort()
      })
      if (signal.aborted) {
        await slot.workspace.stop()
        return { ok: false, reason: 'cancel' }
      }
      active = slot
      return { ok: true }
    } catch {
      return { ok: false, reason: target.mode }
    }
  }
  return {
    current: () => active,
    async change(value) {
      if (closing || pending) return { ok: false, reason: 'busy' }
      const target = destination(value)
      if (!target) return { ok: false, reason: 'address' }
      const controller = new AbortController()
      const done = Promise.resolve().then(() => replace(target, controller))
      pending = { controller, done }
      try {
        return await done
      } finally {
        pending = undefined
      }
    },
    close() {
      if (!closing) {
        closing = Promise.resolve(pending?.done).then(drain)
        pending?.controller.abort()
      }
      return closing
    },
  }
}
