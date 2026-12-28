import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeFileSync, unlinkSync, realpathSync } from 'node:fs'
import { identify, validId, readPrivate, saveJSON } from './roots.mjs'
import { manage } from './operations.mjs'
import { task, taskList } from './tasks.mjs'

export function nativeRead(binary, root, action, body, signal) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    if (Buffer.byteLength(data) > (['save', 'manage'].includes(action) ? 1048576 : 16384))
      throw Error('请求过长')
    const child = execFile(
      binary,
      [action, root.path, root.dev, root.ino],
      {
        env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
        cwd: '/',
        encoding: 'utf8',
        timeout: 9000,
        maxBuffer: (action === 'image' ? 6 : 2) * 1024 * 1024,
        signal,
      },
      (err, stdout) => {
        let reply
        try {
          reply = JSON.parse(stdout)
        } catch {}
        if (err || !reply?.result) return reject(Error(reply?.error || '本机工具没有响应，请重试'))
        resolve(reply.result)
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(data)
  })
}

const grants = {
  files: ['file', 'tree', 'search', 'artifacts', 'saved', 'snapshot', 'forget'],
  editor: ['file'],
  image: ['image'],
  reader: ['file'],
  skills: ['skills', 'skill'],
  tasks: ['tasks', 'begin', 'finish', 'page', 'detail', 'revert', 'discard'],
  fileops: ['file', 'create', 'trash', 'recovery', 'recover', 'external'],
  compare: ['file', 'artifacts', 'saved', 'snapshot', 'forget', 'restore'],
  changes: ['changes', 'file', 'diff', 'history'],
}
function summary({ key, path, created, bytes, truncated }) {
  return { key, path, created, bytes, truncated }
}
function reference({ path, dev, ino }) {
  return { path, dev, ino }
}

// Resolve only the home directory identity for exclusion, never enumerate it.
// Rust independently pins the approved project and checks every fixed child.
export function skillProject(path, home = homedir()) {
  if (
    !home ||
    /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(path) ||
    /^\/(?:users|home)\/[^/]+$|^\/(?:(?:private\/)?var\/)?root(?:\/|$)/i.test(path) ||
    /\/(?:\.|[^/]+\.app(?:\/|$)|(?:applications|library|node_modules|codex|claude-code|claude|openai|anthropic|etc|usr|system)(?:\/|$))/i.test(
      path,
    )
  )
    return false
  try {
    const canonical = realpathSync.native(home)
    return path !== canonical && !canonical.startsWith(path + '/')
  } catch {
    return false
  }
}

// Storage paths contain only a root UUID and a separate, host-generated body UUID.
// The relative source name never participates, including on deletion.
function filename(roots, root, item) {
  if (!validId(root.id) || !validId(item.id)) throw Error('本机产物标识无效')
  return join(roots.dir, root.id + '.' + item.id + '.txt')
}

function saved(roots, root, item) {
  try {
    const text = readPrivate(filename(roots, root, item), 256 * 1024)
    if (Buffer.byteLength(text) === item.bytes)
      return {
        ...summary(item),
        content: {
          path: item.path,
          size: item.size,
          truncated: item.truncated,
          binary: false,
          text,
        },
      }
  } catch {}
  throw Error('无法读取本机产物，请检查副本和权限')
}

function capture(roots, root, key, result) {
  // In this main process the second receipt check and publication form
  // one synchronous operation, even if concurrent native reads finish together.
  const rows = roots.artifacts(root.id)
  const prior = rows.find((item) => item.key === key)
  if (prior) {
    if (prior.path !== result.path) throw Error('产物请求冲突')
    return saved(roots, root, prior)
  }
  if (rows.length >= 50) throw Error('每个目录最多保留 50 份本机产物')
  if (
    result.binary ||
    typeof result.text !== 'string' ||
    Buffer.byteLength(result.text) > 256 * 1024
  )
    throw Error('只能保存限长文本产物')
  const item = {
    id: randomUUID(),
    key,
    created: Date.now(),
    path: result.path,
    bytes: Buffer.byteLength(result.text),
    size: result.size,
    truncated: result.truncated,
  }
  const path = filename(roots, root, item)
  try {
    writeFileSync(path, result.text, { mode: 0o600, flag: 'wx', flush: true })
    saveJSON(roots.index(root.id), [item, ...rows])
  } catch (e) {
    if (e.code !== 'EEXIST') {
      try {
        unlinkSync(path)
      } catch {}
    }
    throw Error('本机产物保存失败，请检查磁盘和权限')
  }
  return { ...summary(item), content: result }
}

export class Requests {
  constructor(binary, roots, confirmDelete, confirmChange) {
    this.binary = binary
    this.roots = roots
    this.confirmDelete = confirmDelete
    this.confirmChange = confirmChange
    this.generation = 0
    this.loading = new Set()
    this.images = 0
    this.skills = new Map()
  }
  revoke() {
    this.generation++
    this.skills.clear()
  }
  close() {
    this.revoke()
    for (const controller of this.loading) controller.abort()
  }
  async link(id, pick) {
    const root = this.roots.authorize(id, 'changes')
    if (!pick) {
      this.revoke()
      this.roots.repository(id, undefined)
      return
    }
    return this.change(root, 'changes', async (confirm, read) => {
      const selected = await pick()
      if (!selected) return
      const repo = identify(selected)
      await confirm({
        message: '允许为此目录读取主仓库 Git 元数据？',
        detail:
          root.path +
          '\n\n主仓库 ' +
          repo.path +
          '\n\n仅供变更审阅、提交记录和获准的本机任务读取必要 Git 元数据。可在变更中解除关联，停用变更插件也会移除本项目的关联。',
        button: '授权读取',
      })
      const result = await read('link', { repository: reference(repo) })
      if (!['worktree', 'submodule'].includes(result.kind)) throw Error('无法确认主仓库关联')
      this.roots.repository(id, { ...repo, kind: result.kind })
    })
  }
  async run(plugin, id, endpoint, body) {
    const root = this.roots.authorize(id, plugin)
    const url = new URL(endpoint, 'https://local.invalid')
    const action = url.pathname.split('/').at(-1)
    if (
      !Object.hasOwn(grants, plugin) ||
      !grants[plugin].includes(action) ||
      url.pathname !== '/sessions/' + id + '/' + action ||
      url.origin !== 'https://local.invalid'
    )
      throw Error('工作区请求无权限')
    if (plugin === 'skills') {
      if (endpoint !== '/sessions/' + id + '/' + action || !skillProject(root.path))
        throw Error('仅可查看受信项目中的技能')
      return this.change(root, plugin, async (confirm, read) => {
        if (action === 'skills') {
          if (body !== undefined) throw Error('技能列表不接受路径')
          await confirm({
            message: '列出当前目录的项目技能？',
            detail:
              root.path +
              '\n\n仅检查 .agents/skills 与 .claude/skills 直属目录的名称及文件信息，每处最多 50 项。不读取正文。',
            button: '列出技能',
          })
          this.skills.clear()
          const { entries, partial } = await read('skills', { operation: 'list' })
          return {
            partial,
            entries: entries.map(({ name, source, stamp }) => {
              const key = randomUUID()
              this.skills.set(key, { id, name, source, stamp })
              return { key, name, source }
            }),
          }
        }
        const item = this.skills.get(body?.key)
        if (!item || item.id !== id || Object.keys(body).length !== 1)
          throw Error('技能选择已失效，请重新列出')
        const { source, name, stamp } = item
        await confirm({
          message: '读取一个项目技能文档？',
          detail:
            join(root.path, '.' + source, 'skills', name, 'SKILL.md') +
            '\n\n仅读取这一份纯文本，最多 64 KiB。请先确认文档不包含敏感信息。不会运行或发送。',
          button: '读取原文',
        })
        return read('skills', { operation: 'document', source, name, stamp })
      })
    }
    if (plugin === 'tasks') {
      this.roots.requireDirectory(root)
      const available = (name) =>
        this.installed?.has(name) && this.roots.read().enabled.includes(name)
      if (action === 'tasks') return taskList(this.roots, id, !!available('fileops'))
      return this.change(root, plugin, (confirm, read) =>
        task({
          roots: this.roots,
          root,
          action,
          body,
          confirm,
          read,
          available,
          backup: (data) => capture(this.roots, root, randomUUID(), data),
        }),
      )
    }
    if (plugin === 'fileops' && action !== 'file') {
      this.roots.requireDirectory(root)
      if (action === 'recovery') {
        return this.roots
          .recovery(id)
          .filter((row) => this.roots.held(id, row.key))
          .map(({ key, path, bytes, created }) => ({ key, path, bytes, created }))
      }
      return this.change(root, plugin, (confirm, read) =>
        manage({ action, root, body, confirm, read, roots: this.roots, editor: this.editor }),
      )
    }
    if (['artifacts', 'saved', 'snapshot', 'forget', 'restore'].includes(action)) {
      this.roots.requireDirectory(root)
      const rows = this.roots.artifacts(id)
      if (action === 'saved') return rows.map(summary)
      if (!validId(body?.key)) throw Error('本机产物标识无效')
      const item = rows.find((x) => x.key === body.key)
      // Check the receipt before opening the source. Replaying a capture
      // after a source rename or removal must not create a new artifact.
      if (action === 'artifacts') {
        if (item && item.path !== body.path) throw Error('产物请求冲突')
        if (item) return saved(this.roots, root, item)
      } else {
        if (!item) throw Error('本机产物已移除，请刷新列表')
        if (action === 'snapshot') return saved(this.roots, root, item).content
        if (action === 'restore')
          return this.change(root, plugin, (confirm, read) =>
            this.restore(root, item, body, confirm, read),
          )
        return this.forget(root, item, plugin)
      }
    }
    if (this.loading.size >= 8) throw Error('文件加载较多，请稍后重试')
    if (action === 'image' && this.images >= 2) throw Error('图片正在加载，请稍后重试')
    const input = {
      path: action === 'artifacts' ? body?.path : (url.searchParams.get('path') ?? '.'),
      staged: url.searchParams.get('staged') === 'true',
      query: url.searchParams.get('query') ?? '',
      text: url.searchParams.get('text') === 'true',
    }
    if (
      plugin === 'reader' &&
      (body !== undefined ||
        endpoint !== '/sessions/' + id + '/file?path=' + encodeURIComponent(input.path) ||
        !/\.(?:md|mdx|markdown|html?|svg)$/i.test(input.path))
    )
      throw Error('文档阅读只接受单个 Markdown、HTML 或 SVG 相对路径')
    if (plugin === 'changes' && action !== 'file' && root.repository)
      input.repository = reference(root.repository)
    const controller = new AbortController()
    this.loading.add(controller)
    if (action === 'image') this.images++
    try {
      const result = await nativeRead(
        this.binary,
        root,
        action === 'artifacts' ? 'file' : action,
        input,
        controller.signal,
      )
      controller.signal.throwIfAborted()
      const active = this.roots.authorize(id, plugin)
      if (plugin === 'changes' && active.repository?.id !== root.repository?.id)
        throw Error('主仓库关联已变化')
      if (
        plugin === 'reader' &&
        (result.truncated || result.binary || typeof result.text !== 'string')
      )
        throw Error('只支持 256 KiB 以内的完整 UTF-8 文档')
      if (action !== 'artifacts') return result
      this.roots.requireDirectory(root)
      if (plugin === 'compare' && (result.truncated || result.binary))
        throw Error('只能记录完整的 UTF-8 文本快照，最大 256 KiB')
      return capture(this.roots, root, body.key, result)
    } finally {
      this.loading.delete(controller)
      if (action === 'image') this.images--
    }
  }
  // Serialize the complete review, prompt and publication. Revalidate after
  // every async step. Never interrupt an already confirmed atomic publication.
  async change(root, plugin, operation) {
    if (!this.confirmChange || this.confirming) throw Error('请先完成当前本机确认')
    const version = this.generation
    const check = () => {
      if (this.generation !== version) throw Error('当前授权已切换，请重新操作')
      const active = this.roots.authorize(root.id, plugin)
      this.roots.requireDirectory(active)
      if (active.dev !== root.dev || active.ino !== root.ino || active.path !== root.path)
        throw Error('目录已更改')
    }
    const confirm = async (details) => {
      check()
      if ((await this.confirmChange(details)) !== true) throw Error('已取消本机操作')
      check()
    }
    const read = async (action, body) => {
      check()
      const data = await nativeRead(this.binary, root, action, body)
      check()
      return data
    }
    this.confirming = true
    try {
      return await operation(confirm, read)
    } finally {
      this.confirming = false
    }
  }
  async restore(root, item, body, confirm, read) {
    const path = item.path
    const snapshot = () => {
      const record = this.roots.artifacts(root.id).find((x) => x.id === item.id)
      if (
        !record ||
        record.path !== path ||
        record.key !== item.key ||
        record.truncated ||
        saved(this.roots, root, record).content.text !== body.snapshot
      )
        throw Error('快照已变化或不完整，请重新对比')
    }
    const source = async () => {
      const current = await read('file', { path })
      if (
        current.binary ||
        current.truncated ||
        current.text !== body.original ||
        current.text === body.snapshot
      )
        throw Error('文件已变化、不完整或相同，请重新对比')
      return current
    }
    snapshot()
    await source()
    await confirm({
      message: '将快照还原到本机文件？',
      detail:
        join(root.path, path) +
        '\n\n快照时间 ' +
        new Date(item.created).toLocaleString() +
        ' · ' +
        item.bytes +
        ' 字节。会先保留当前版本的文本副本。替换可能改变扩展属性和访问控制列表，请先保存其他草稿。',
      button: '保留副本并还原',
    })
    const before = await source()
    snapshot()
    capture(this.roots, root, randomUUID(), before)
    return read('save', { path, original: before.text, text: body.snapshot })
  }
  async forget(root, item, plugin) {
    if (!this.confirmDelete || this.confirming) throw Error('无法确认删除，请稍后重试')
    const version = this.generation
    this.confirming = true
    try {
      if ((await this.confirmDelete(summary(item))) !== true) return false
      if (this.generation !== version) throw Error('当前会话已切换')
      const active = this.roots.authorize(root.id, plugin)
      this.roots.requireDirectory(active)
      const rows = this.roots.artifacts(root.id)
      const current = rows.find((x) => x.key === item.key)
      if (current?.id !== item.id) throw Error('本机产物已变化，请刷新列表')
      const index = this.roots.index(root.id)
      saveJSON(
        index,
        rows.filter((x) => x.id !== item.id),
      )
      try {
        unlinkSync(filename(this.roots, root, item))
      } catch (e) {
        if (e.code !== 'ENOENT') {
          saveJSON(index, rows)
          throw Error('本机副本未删除，请检查权限')
        }
      }
      return true
    } finally {
      this.confirming = false
    }
  }
}
