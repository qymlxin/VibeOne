import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { loadJSON, saveJSON } from './roots.mjs'

export function nativeRead(binary, root, action, body, signal) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    if (Buffer.byteLength(data) > 16384) throw Error('请求过长')
    const child = execFile(
      binary,
      [action, root.path, root.dev, root.ino],
      {
        env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
        cwd: '/',
        encoding: 'utf8',
        timeout: 9000,
        maxBuffer: 2 * 1024 * 1024,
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
  files: ['file', 'tree', 'search', 'artifacts', 'saved'],
  changes: ['changes', 'file', 'diff', 'history'],
}
export class Requests {
  constructor(binary, roots) {
    this.binary = binary
    this.roots = roots
    this.loading = new Set()
  }
  close() {
    for (const controller of this.loading) controller.abort()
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
    const vault = join(this.roots.dir, id + '.json')
    if (action === 'saved') return loadJSON(vault, [])
    if (this.loading.size >= 8) throw Error('文件加载较多，请稍后重试')
    const input = {
      path: action === 'artifacts' ? body?.path : (url.searchParams.get('path') ?? '.'),
      staged: url.searchParams.get('staged') === 'true',
      query: url.searchParams.get('query') ?? '',
      text: url.searchParams.get('text') === 'true',
    }
    const controller = new AbortController()
    this.loading.add(controller)
    try {
      const result = await nativeRead(
        this.binary,
        root,
        action === 'artifacts' ? 'file' : action,
        input,
        controller.signal,
      )
      controller.signal.throwIfAborted()
      this.roots.authorize(id, plugin)
      if (action !== 'artifacts') return result
      if (result.binary || !/^[a-f0-9-]{36}$/.test(body?.key)) throw Error('只能保存文本产物')
      const rows = loadJSON(vault, [])
      const prior = rows.find((x) => x.key === body.key)
      if (prior) {
        if (prior.path !== result.path) throw Error('产物请求冲突')
        return prior
      }
      if (rows.length >= 50) throw Error('每个目录最多保留 50 份本机产物')
      const record = { key: body.key, created: Date.now(), path: result.path, content: result }
      saveJSON(vault, [record, ...rows])
      return record
    } finally {
      this.loading.delete(controller)
    }
  }
}
