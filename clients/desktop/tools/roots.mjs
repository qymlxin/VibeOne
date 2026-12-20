import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, sep } from 'node:path'
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'

const hash = (...args) => createHash('sha256').update(JSON.stringify(args)).digest('hex')
export function identify(path) {
  const canonical = realpathSync.native(path)
  const stat = statSync(canonical, { bigint: true })
  if (!stat.isDirectory() || dirname(canonical) === canonical || /[\u0000-\u001f]/u.test(canonical))
    throw Error('请选择可信的项目子目录')
  return {
    id: randomUUID(),
    name: basename(canonical),
    path: canonical,
    dev: String(stat.dev),
    ino: String(stat.ino),
  }
}

export function loadJSON(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw Error('本地偏好无法读取，请检查配置文件')
  }
}
export function saveJSON(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  renameSync(temp, path)
}

// The renderer only ever sees labels and opaque IDs. No caller selects a path via IPC.
export class Roots {
  constructor(dir, origin, { user, project, session }) {
    this.dir = join(dir, hash(origin, user, project))
    this.key = hash(session)
    this.file = join(this.dir, 'roots.json')
  }
  read() {
    return loadJSON(this.file, { roots: [], selection: {}, enabled: [] })
  }
  view(state = this.read()) {
    const { roots, selection, enabled } = state
    const current = roots.find((r) => r.id === selection[this.key])
    return {
      roots: roots.map(({ id, name }) => ({ id, name })),
      current: current?.id ?? '',
      enabled,
    }
  }
  add(paths) {
    const data = this.read()
    let first
    for (const path of paths) {
      const next = identify(path)
      const found = data.roots.find((r) => r.ino === next.ino && r.dev === next.dev)
      if (!found) {
        if (
          data.roots.some(
            (r) =>
              r.path === next.path ||
              r.path.startsWith(next.path + sep) ||
              next.path.startsWith(r.path + sep),
          )
        )
          throw Error('目录已包含其他工作目录、被包含或已被替换')
        if (data.roots.length >= 32) throw Error('最多关联 32 个目录')
        data.roots.push(next)
      }
      first ??= found ?? next
    }
    if (first) data.selection[this.key] = first.id
    saveJSON(this.file, data)
    return this.view(data)
  }
  change(action, id) {
    const data = this.read()
    if (!data.roots.some((r) => r.id === id)) throw Error('目录未授权')
    if (action === 'select') data.selection[this.key] = id
    else if (action === 'remove') {
      data.roots = data.roots.filter((r) => r.id !== id)
      for (const [key, value] of Object.entries(data.selection))
        if (value === id) delete data.selection[key]
    } else throw Error('未知操作')
    saveJSON(this.file, data)
    return this.view(data)
  }
  enable(plugin, enabled) {
    const data = this.read()
    data.enabled = data.enabled.filter((x) => x !== plugin)
    if (enabled) data.enabled.push(plugin)
    saveJSON(this.file, data)
    return this.view(data)
  }
  authorize(id, plugin) {
    const data = this.read()
    const root = data.roots.find((r) => r.id === id)
    if (!data.enabled.includes(plugin) || !root || data.selection[this.key] !== id)
      throw Error('目录或插件未授权')
    return root
  }
}
