import { createHash, randomUUID } from 'node:crypto'
import { preferences } from './preferences.mjs'
import { basename, dirname, join, sep } from 'node:path'
import {
  mkdirSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
  lstatSync,
  openSync,
  fstatSync,
  closeSync,
  constants,
  unlinkSync,
} from 'node:fs'

const hash = (...args) => createHash('sha256').update(JSON.stringify(args)).digest('hex')
const identity = ({ path, dev, ino }) => hash(path, dev, ino)
export const validId = (id) =>
  typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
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

function privateDirectory(path) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid())
    throw Error('本地存储目录不可用')
}

export function readPrivate(path, limit) {
  privateDirectory(dirname(path))
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid() ||
      stat.mode & 0o077 ||
      stat.size > limit
    )
      throw Error('本地数据文件不可用')
    const bytes = Buffer.alloc(stat.size + 1)
    if (readSync(fd, bytes) !== stat.size) throw Error('本地文件读取失败')
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(0, stat.size),
    )
  } finally {
    closeSync(fd)
  }
}

export function loadJSON(path, fallback) {
  try {
    return JSON.parse(readPrivate(path, 1024 * 1024))
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw Error('本地偏好无法读取，请检查配置文件')
  }
}
export function saveJSON(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  privateDirectory(dirname(path))
  const json = JSON.stringify(data)
  if (Buffer.byteLength(json) > 1024 * 1024) throw Error('本地偏好已满')
  const temp = path + '.' + randomUUID()
  try {
    writeFileSync(temp, json, { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temp, path)
  } catch (e) {
    if (e.code !== 'EEXIST') {
      try {
        unlinkSync(temp)
      } catch {}
    }
    throw Error('本地存储更新失败')
  }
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
    const repository = current?.repository
    return {
      roots: roots.map(({ id, name }) => ({ id, name })),
      current: current?.id ?? '',
      preferences: preferences(state.preferences),
      enabled,
      ...(repository && enabled.includes('changes')
        ? {
            repository: { id: repository.id, name: repository.name, kind: repository.kind },
          }
        : {}),
    }
  }
  configure(changes, installed) {
    const data = this.read()
    data.preferences = { ...preferences(data.preferences), ...preferences(changes, installed) }
    saveJSON(this.file, data)
  }
  add(paths) {
    const data = this.read()
    let first
    for (const path of paths) {
      const next = identify(path)
      const found = data.roots.find((r) => r.ino === next.ino && r.dev === next.dev)
      if (found && found.path !== next.path) throw Error('此目录已移动，请先解除原关联')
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
        // Retention is not authorization. Recover an ID only after the native
        // picker resolves the exact same physical directory in this namespace.
        const fingerprint = identity(next)
        const retained = data.retained?.[fingerprint]
        if (validId(retained)) {
          next.id = retained
          delete data.retained[fingerprint]
        }
        data.roots.push(next)
      }
      first ??= found ?? next
    }
    if (first) data.selection[this.key] = first.id
    saveJSON(this.file, data)
    return this.view(data)
  }
  change(action, id, retainedCount = 0) {
    const data = this.read()
    const root = data.roots.find((r) => r.id === id)
    if (!root) throw Error('目录未授权')
    if (action === 'select') data.selection[this.key] = id
    else if (action === 'remove') {
      const count = this.artifactCount(id)
      if (count !== retainedCount) throw Error('本机产物已变化，请重新确认')
      if (count) {
        data.retained ??= {}
        data.retained[identity(root)] = id
      }
      data.roots = data.roots.filter((r) => r.id !== id)
      for (const [key, value] of Object.entries(data.selection))
        if (value === id) delete data.selection[key]
    } else throw Error('未知操作')
    saveJSON(this.file, data)
    return this.view(data)
  }
  index(id) {
    if (!validId(id)) throw Error('目录标识无效')
    return join(this.dir, id + '.index.json')
  }
  artifacts(id) {
    const rows = loadJSON(this.index(id), [])
    if (
      !Array.isArray(rows) ||
      rows.length > 50 ||
      new Set(rows.map((row) => row?.id)).size !== rows.length ||
      new Set(rows.map((row) => row?.key)).size !== rows.length ||
      !rows.every(
        (row) =>
          validId(row?.key) &&
          validId(row.id) &&
          typeof row.path === 'string' &&
          Number.isSafeInteger(row.created) &&
          Number.isSafeInteger(row.size) &&
          Number.isInteger(row.bytes) &&
          row.bytes >= 0 &&
          row.bytes <= 256 * 1024 &&
          typeof row.truncated === 'boolean',
      )
    )
      throw Error('无法读取本机产物清单')
    return rows
  }
  artifactCount(id) {
    if (!this.read().roots.some((r) => r.id === id)) throw Error('目录未授权')
    return this.artifacts(id).length + this.recovery(id).length + this.tasks(id).length
  }
  taskIndex(id) {
    if (!validId(id)) throw Error('目录标识无效')
    return join(this.dir, id + '.tasks.json')
  }
  tasks(id) {
    const rows = loadJSON(this.taskIndex(id), [])
    const receipt = (item) =>
      validId(item?.id) && typeof item.digest === 'string' && /^[a-f0-9]{64}$/.test(item.digest)
    const counts = (data) =>
      [data?.files, data?.omitted, data?.metadata].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
      )
    if (
      !Array.isArray(rows) ||
      rows.length > 3 ||
      new Set(rows.map((row) => row?.key)).size !== rows.length ||
      !rows.every(
        (row) =>
          validId(row?.key) &&
          typeof row.title === 'string' &&
          typeof row.scope === 'string' &&
          Number.isSafeInteger(row.started) &&
          receipt(row.basis) &&
          counts(row.before) &&
          (!row.report ||
            (receipt(row.report) &&
              counts(row.after) &&
              Number.isSafeInteger(row.ended) &&
              Number.isSafeInteger(row.changes))),
      )
    )
      throw Error('无法读取本机任务列表')
    return rows
  }
  recoveryIndex(id) {
    if (!validId(id)) throw Error('目录标识无效')
    return join(this.dir, id + '.recovery.json')
  }
  vault(id, key) {
    if (!validId(id) || !validId(key)) throw Error('恢复标识无效')
    const { path, dev, ino } = identify(this.dir)
    privateDirectory(path)
    return { path, dev, ino, slot: hash(id, key) + '.held' }
  }
  // Reserve the receipt before Rust moves the entry. A completed move is
  // recoverable even if the desktop exits before receiving its reply.
  recovery(id) {
    const rows = loadJSON(this.recoveryIndex(id), [])
    if (
      !Array.isArray(rows) ||
      rows.length > 50 ||
      new Set(rows.map((item) => item?.key)).size !== rows.length ||
      !rows.every(
        (row) =>
          validId(row?.key) &&
          typeof row.path === 'string' &&
          row.path.length <= 1024 &&
          typeof row.source?.dev === 'string' &&
          typeof row.source.ino === 'string' &&
          typeof row.digest === 'string' &&
          /^[a-f0-9]{64}$/.test(row.digest) &&
          Number.isSafeInteger(row.created) &&
          Number.isSafeInteger(row.bytes) &&
          row.bytes >= 0 &&
          row.bytes <= 262144,
      )
    ) {
      throw Error('本机恢复清单无效')
    }
    return rows
  }
  held(id, key) {
    const { path, slot } = this.vault(id, key)
    try {
      lstatSync(join(path, slot))
      return true
    } catch (e) {
      if (e.code === 'ENOENT') return false
      throw Error('无法检查本机恢复区')
    }
  }
  reserve(id, item) {
    // An interrupted preflight or completed restore can leave an empty
    // reservation. Allow ample time for the native helper to finish first.
    const rows = this.recovery(id).filter(
      (row) => Date.now() - row.created < 120000 || this.held(id, row.key),
    )
    if (rows.length >= 50) throw Error('本机恢复区已满，请先恢复部分文件')
    saveJSON(this.recoveryIndex(id), [item, ...rows])
  }
  retire(id, key) {
    if (this.held(id, key)) return
    saveJSON(
      this.recoveryIndex(id),
      this.recovery(id).filter((row) => row.key !== key),
    )
  }
  requireDirectory(root) {
    try {
      if (identity(identify(root.path)) === identity(root)) return
    } catch {}
    throw Error('工作目录已变化，请重新授权')
  }
  enable(plugin, enabled) {
    const data = this.read()
    data.enabled = data.enabled.filter((x) => x !== plugin)
    if (enabled) data.enabled.push(plugin)
    if (!enabled && plugin === 'changes') {
      for (const root of data.roots) delete root.repository
    }
    saveJSON(this.file, data)
    return this.view(data)
  }
  repository(id, repository) {
    const data = this.read()
    const root = data.roots.find((r) => r.id === id)
    if (!root || data.selection[this.key] !== id || !data.enabled.includes('changes'))
      throw Error('目录或插件未授权')
    if (repository) root.repository = repository
    else delete root.repository
    saveJSON(this.file, data)
  }
  authorize(id, plugin) {
    const data = this.read()
    const root = data.roots.find((r) => r.id === id)
    if (!data.enabled.includes(plugin) || !root || data.selection[this.key] !== id)
      throw Error('目录或插件未授权')
    return root
  }
}
