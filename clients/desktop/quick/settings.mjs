import { isAbsolute, join, sep } from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { projectId } from './access.mjs'
import { checkoutScope, verifyScope } from './checkout.mjs'
import { scratch } from './scratch.mjs'
import { componentState, installComponent, removeComponent } from './components.mjs'

const reasons = new Set([
  'busy',
  'project',
  'sdk',
  'offline',
  'invalid',
  'workspace',
  'install',
  'cancel',
  'declined',
  'component',
])
const fail = (reason) => ({ ok: false, reason: reasons.has(reason) ? reason : 'offline' })
const ok = (value) => ({ ok: true, value })
const within = (base, dir) => dir === base || dir.startsWith(base + sep)
const checkKey = (key) =>
  typeof key === 'string' &&
  key.length >= 32 &&
  key.length <= 4096 &&
  /^sk-ant-api[0-9]+-[\x21-\x7e]+$/.test(key)

// One trusted settings window at a time. Never accept a project, credential
// location, path, network destination or executable from a renderer command.
export function settingsSession({
  project,
  projects,
  data,
  resource,
  detect,
  choose,
  confirmWrite = async () => false,
  agents,
  utility,
  empty = scratch,
  inspect = componentState,
  install = installComponent,
  remove = removeComponent,
}) {
  if (!projectId(project)) throw Error('project')
  let reviewed
  let selected = null,
    checkout,
    component,
    operation,
    installing,
    launching = false,
    closed = false
  const checkOpen = () => {
    if (closed) throw Error('cancel')
  }
  async function status() {
    const [list, tools] = await Promise.all([projects(), detect()])
    const active = agents.status()
    const chosen = list.find((row) => row.id === project)
    const running = active && list.find((row) => row.id === active.project)
    if (!chosen && !active) throw Error('project')
    reviewed = active ? undefined : chosen.name
    const folder = active ? active.workspace : selected
    const blank = active && folder === join(data, 'quick-projects', active.project)
    return {
      name: (active ? running : chosen)?.name ?? '已归档项目',
      current: !active || active.project === project,
      detected: { codex: tools.codex === true, claude: tools.claude === true },
      active: active
        ? { codex: active.codex, claude: active.claude, ...(active.edit ? { edit: true } : {}) }
        : null,
      folder: blank ? null : folder,
    }
  }
  async function perform(action, args) {
    checkOpen()
    if (action !== 'start' && args.length) return fail('invalid')
    if (action === 'status') return ok(await status())
    if (action === 'stop') {
      if (!agents.status()) return fail('offline')
      await agents.stop()
      selected = null
      checkout = undefined
      component = undefined
      return ok(await status())
    }
    if (agents.status()) return fail('busy')
    switch (action) {
      case 'choose': {
        const dir = await choose()
        if (dir !== undefined) {
          try {
            if (
              !isAbsolute(dir) ||
              dir === '/' ||
              /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(dir) ||
              (await realpath(dir)) !== dir ||
              within(dir, data) ||
              within(data, dir) ||
              !(await lstat(dir)).isDirectory()
            )
              return fail('workspace')
          } catch {
            return fail('workspace')
          }
          selected = dir
          checkout = checkoutScope(dir, data)
        }
        return ok(selected)
      }
      case 'reset':
        selected = null
        checkout = undefined
        return ok(null)
      case 'inspect':
        try {
          component = await inspect(data)
          return ok(component)
        } catch {
          return fail('component')
        }
      case 'install': {
        if (component !== 'missing' && component !== 'repair') return fail('invalid')
        installing = new AbortController()
        try {
          await install({ data, resource, utility, signal: installing.signal })
          component = 'ready'
          return ok(component)
        } catch {
          return fail(installing.signal.aborted ? 'cancel' : 'install')
        } finally {
          installing = undefined
        }
      }
      case 'remove':
        if (!['ready', 'repair'].includes(component)) return fail('invalid')
        try {
          await remove(data)
          component = 'missing'
          return ok(component)
        } catch {
          return fail('component')
        }
      case 'start': {
        const [codex, claudeKey, requestWrite = false] = args
        const claude = claudeKey !== undefined
        if (
          args.length > 3 ||
          typeof requestWrite !== 'boolean' ||
          typeof codex !== 'boolean' ||
          (!codex && !claude) ||
          (claude && (component !== 'ready' || !checkKey(claudeKey)))
        )
          return fail('invalid')
        async function checkProject() {
          const list = await projects()
          checkOpen()
          if (!reviewed || !list.some((row) => row.id === project && row.name === reviewed))
            throw Error('project')
          if (agents.status()) throw Error('busy')
        }
        await checkProject()
        let writeScope
        if (requestWrite) {
          verifyScope(checkout, selected, data)
          const granted = await confirmWrite({
            project,
            name: reviewed,
            workspace: selected,
            codex,
            claude,
          })
          checkOpen()
          if (granted !== true) return fail('declined')
          await checkProject()
          writeScope = verifyScope(checkout, selected, data)
        }
        const workspace = selected ?? (await empty(data, resource, project))
        checkOpen()
        launching = true
        try {
          await agents.start({
            project,
            workspace,
            codex,
            ...(claude ? { claudeKey } : {}),
            ...(writeScope ? { writeScope } : {}),
          })
          if (closed) {
            await agents.stop()
            return fail('cancel')
          }
          return ok(null)
        } finally {
          launching = false
        }
      }
      default:
        return fail('invalid')
    }
  }
  return {
    async request(action, ...args) {
      if (closed) return fail('cancel')
      if (action === 'cancel' && !args.length && installing) {
        installing.abort()
        return ok(null)
      }
      if (operation) return fail('busy')
      operation = perform(action, args).catch((error) => fail(error?.message))
      try {
        return await operation
      } finally {
        operation = undefined
      }
    },
    async close() {
      closed = true
      installing?.abort()
      await Promise.allSettled([operation, launching ? agents.stop() : undefined])
    },
  }
}
