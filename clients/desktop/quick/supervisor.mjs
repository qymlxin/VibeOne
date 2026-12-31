import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, sep } from 'node:path'
import { verifyExecutables } from './detect.mjs'
import { verifyScope } from './checkout.mjs'
import { projectId } from './access.mjs'
import { privateDirectory } from './lifecycle.mjs'

const reasons = ['invalid', 'workspace', 'offline', 'sdk', 'busy', 'project']
const safeError = (reason) => Error(reasons.includes(reason) ? reason : 'offline')
const within = (parent, dir) => parent === dir || dir.startsWith(parent + sep)

function inputs(options, data) {
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).some(
      (name) =>
        !['project', 'workspace', 'codex', 'claudeKey', 'writeScope', 'executables'].includes(name),
    )
  )
    throw Error('invalid')
  const { project, workspace, codex, claudeKey } = options
  if (!projectId(project)) throw Error('project')
  const claude = claudeKey !== undefined
  if (
    typeof codex !== 'boolean' ||
    (!codex && !claude) ||
    (claude &&
      (typeof claudeKey !== 'string' ||
        claudeKey.length < 32 ||
        claudeKey.length > 4096 ||
        !/^sk-ant-api[0-9]+-[\x21-\x7e]+$/.test(claudeKey)))
  )
    throw Error('invalid')
  try {
    privateDirectory(data)
    if (
      !isAbsolute(workspace) ||
      workspace === '/' ||
      /\p{Cc}/u.test(workspace) ||
      within(workspace, data) ||
      (within(data, workspace) && workspace !== join(data, 'quick-projects', project)) ||
      realpathSync(workspace) !== workspace ||
      !lstatSync(workspace).isDirectory() ||
      (codex && !lstatSync(join(workspace, '.git')).isDirectory())
    )
      throw Error()
    const writeScope = Object.hasOwn(options, 'writeScope')
      ? verifyScope(options.writeScope, workspace, data)
      : undefined
    const state = privateDirectory(join(data, 'quick-state'), true)
    return {
      state,
      writeScope,
      view: { project, workspace, codex, claude, ...(writeScope ? { edit: true } : {}) },
    }
  } catch {
    throw Error('workspace')
  }
}

// Private messages are the only route into the utility process. No provider
// settings or grant appear in its command line, environment or status output.
function runWorker(file, payload, { utility, home, resource, timeout }, failed) {
  const child = utility.fork(file, [], {
    cwd: resource,
    env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
    execArgv: [],
    stdio: 'ignore',
    serviceName: 'VibeOne personal worker',
  })
  const ready = Promise.withResolvers()
  const closed = Promise.withResolvers()
  let sent = false,
    active = false,
    ended = false,
    stopping = false
  const limit = setTimeout(() => fail('offline'), timeout)
  function fail(reason) {
    if (stopping) return
    clearTimeout(limit)
    ready.reject(safeError(reason))
    failed()
  }
  child.once('spawn', () => {
    if (stopping || ended || !payload) return
    try {
      sent = true
      child.postMessage(payload)
    } catch {
      fail('offline')
    } finally {
      payload = undefined
    }
  })
  child.on('message', (message) => {
    if (stopping || ended) return
    if (!sent || !message || typeof message !== 'object') return fail('offline')
    const count = Object.keys(message).length
    if (!active && count === 1 && message.type === 'ready') {
      active = true
      clearTimeout(limit)
      ready.resolve()
    } else if (count === 2 && message.type === 'error') fail(message.reason)
    else fail('offline')
  })
  child.on('error', () => fail('offline'))
  child.once('exit', () => {
    ended = true
    closed.resolve()
    fail('offline')
  })
  return {
    ready: ready.promise,
    cancelLaunch() {
      payload = undefined
    },
    async stop() {
      stopping = true
      payload = undefined
      clearTimeout(limit)
      ready.reject(Error('offline'))
      if (ended) return
      const kill = setTimeout(() => child.kill(), timeout)
      try {
        if (sent) child.postMessage({ type: 'stop' })
        else child.kill()
      } catch {
        child.kill()
      }
      try {
        await closed.promise
      } finally {
        clearTimeout(kill)
      }
    },
  }
}

export function supervisor({
  host,
  home,
  data,
  resource,
  utility,
  resolveWorker,
  changed,
  fatal,
  timeout = 10000,
}) {
  let session
  // Keep the admission slot until the grant has been withdrawn and the actual
  // process has exited. A late resolution must not launch a cancelled worker.
  function revoke(current) {
    current.process?.cancelLaunch()
    current.closing ??= Promise.resolve().then(async () => {
      try {
        if ((await current.granted) && host.alive()) {
          try {
            await host.disable()
          } catch {
            fatal()
          }
        }
      } finally {
        await current.process?.stop()
        if (session === current) session = undefined
      }
    })
    return current.closing
  }
  async function start(options) {
    if (session) throw Error('busy')
    if (!host.alive()) throw Error('offline')
    const { state, view, writeScope } = inputs(options, data)
    const { project, workspace, codex, claude } = view
    const executables = structuredClone(options.executables)
    const current = {}
    session = current
    const check = () => {
      if (current.closing || !host.alive()) throw Error('offline')
      if (writeScope) verifyScope(writeScope, workspace, data)
      verifyExecutables(executables, { home, workspace, codex, claude })
    }
    try {
      let file
      try {
        file = await resolveWorker({ data, resource, claude })
        if (
          !isAbsolute(file) ||
          basename(file) !== 'worker.cjs' ||
          realpathSync(file) !== file ||
          !lstatSync(file).isFile()
        )
          throw Error()
      } catch {
        throw Error('sdk')
      }
      check()
      const engines = [...(codex ? ['codex'] : []), ...(claude ? ['claude'] : [])]
      const grant = host.enable(project, engines)
      current.granted = grant.then(
        () => true,
        () => false,
      )
      const worker = await grant
      check()
      current.process = runWorker(
        file,
        {
          type: 'start',
          project,
          worker,
          workspace,
          state,
          codex,
          executables,
          ...(claude ? { claudeKey: options.claudeKey } : {}),
          ...(writeScope ? { writeScope } : {}),
        },
        { utility, home, resource, timeout },
        () => {
          if (current.closing) return
          void revoke(current)
            .then(() => {
              if (current.view) changed()
            })
            .catch(fatal)
        },
      )
      await current.process.ready
      check()
      current.view = view
    } catch (error) {
      await revoke(current)
      throw safeError(error?.message)
    }
  }
  return {
    start,
    stop: async () => {
      if (session) await revoke(session)
    },
    status: () => (session?.view && !session.closing ? { ...session.view } : null),
  }
}
