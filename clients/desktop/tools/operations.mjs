import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { validId } from './roots.mjs'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'

const digest = (text) => createHash('sha256').update(text).digest('hex')

// Only trusted application paths. Never pass a file to its default handler,
// look up a command in the user's PATH or run a shell or repository script.
function editorTarget(choice, file, { platform = process.platform, available = existsSync }) {
  if (!['text', 'code'].includes(choice)) throw Error('不支持此编辑器')
  if (platform === 'darwin') {
    const app =
      choice === 'code'
        ? '/Applications/Visual Studio Code.app'
        : '/System/Applications/TextEdit.app'
    if (available(app))
      return {
        binary: '/usr/bin/open',
        args: ['-a', app, file],
        label: choice === 'code' ? 'VS Code' : 'TextEdit',
        wait: true,
      }
  }
  if (platform === 'linux') {
    const options =
      choice === 'code'
        ? [['/usr/share/code/code', 'VS Code']]
        : [
            ['/usr/bin/gnome-text-editor', 'GNOME Text Editor'],
            ['/usr/bin/gedit', 'gedit'],
            ['/usr/bin/kate', 'Kate'],
          ]
    for (const [binary, label] of options)
      if (available(binary)) return { binary, label, args: [file], wait: false }
  }
  throw Error('未在标准安装位置找到该编辑器，请选择其他编辑器')
}
function openEditor({ binary, args, wait }) {
  return new Promise((resolve, reject) => {
    const env = { PATH: '/usr/bin:/bin' }
    for (const name of [
      'LANG',
      'HOME',
      'DISPLAY',
      'WAYLAND_DISPLAY',
      'XDG_RUNTIME_DIR',
      'DBUS_SESSION_BUS_ADDRESS',
    ]) {
      if (process.env[name]) env[name] = process.env[name]
    }
    const child = spawn(binary, args, {
      cwd: '/',
      env,
      shell: false,
      stdio: 'ignore',
      detached: !wait,
      timeout: wait ? 10000 : 0,
    })
    const fail = () => reject(Error('无法打开外部编辑器，请检查安装和权限'))
    child.once('error', fail)
    if (wait) child.once('exit', (code) => (code === 0 ? resolve() : fail()))
    else
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
  })
}

// Request only the operation the native owner is about to present. A renderer
// cannot supply an approved parent, private location or absolute workspace path.
export async function manage({ action, root, body, confirm, read, roots, editor = {} }) {
  if (action === 'external') {
    const { path, original } = body ?? {}
    const review = () => read('manage', { operation: 'review', path, original })
    const { source } = await review()
    // Workspace descriptors are not plain editor documents.
    if (/\.(?:code-workspace|desktop|webloc|url)$/i.test(path)) throw Error('请选择普通的文本文件')
    const file = join(root.path, path)
    const target = editorTarget(body.editor, file, editor)
    await confirm({
      message: '使用 ' + target.label + ' 打开本机文本？',
      detail: file + '\n\n该编辑器由系统独立运行。编辑后请在工作台重新读取文件。',
      button: '外部打开',
    })
    const after = (await review()).source
    if (after.dev !== source.dev || after.ino !== source.ino)
      throw Error('文件已被替换，请重新预览')
    await (editor.launch ?? openEditor)(target)
    return { label: target.label }
  }
  if (action === 'create') {
    const { path, text } = body ?? {}
    if (typeof path !== 'string' || typeof text !== 'string' || Buffer.byteLength(text) > 262144)
      throw Error('请选择 256 KiB 内的文本')
    const { parent, size } = await read('manage', { operation: 'plan', path, text })
    await confirm({
      message: '在本机新建文本文件？',
      detail: join(root.path, path) + '\n\n将写入 ' + size + ' 字节。仅在目标不存在时新建。',
      button: '新建文件',
    })
    return read('manage', { operation: 'create', path, text, parent })
  }
  if (action === 'trash') {
    const { path, original } = body ?? {}
    const { source, size } = await read('manage', { operation: 'review', path, original })
    await confirm({
      message: '将文件移到本机恢复区？',
      detail:
        join(root.path, path) +
        '\n\n原位置将不再有此文件。' +
        size +
        ' 字节会保留在本机应用数据中，清除应用数据前请先恢复。请先保存其他草稿。',
      button: '移至恢复区',
    })
    const key = randomUUID()
    const store = roots.vault(root.id, key)
    roots.reserve(root.id, {
      key,
      path,
      bytes: size,
      source,
      created: Date.now(),
      digest: digest(original),
    })
    try {
      return await read('manage', { operation: 'trash', path, original, source, store })
    } finally {
      roots.retire(root.id, key)
    }
  }
  if (action === 'recover') {
    if (!validId(body?.key)) throw Error('恢复标识无效')
    const item = roots.recovery(root.id).find((row) => row.key === body.key)
    if (!item) throw Error('恢复记录已不存在，请刷新')
    const { key, path, source } = item
    const store = roots.vault(root.id, key)
    const { parent, original } = await read('manage', { operation: 'inspect', path, source, store })
    if (digest(original) !== item.digest) throw Error('恢复区文件内容已变化，已停止恢复')
    await confirm({
      message: '将文件恢复到原位置？',
      detail:
        join(root.path, path) +
        '\n\n移入时间 ' +
        new Date(item.created).toLocaleString() +
        ' · ' +
        item.bytes +
        ' 字节。仅在目标不存在时恢复。',
      button: '恢复文件',
    })
    try {
      return await read('manage', { operation: 'recover', path, original, source, parent, store })
    } finally {
      roots.retire(root.id, key)
    }
  }
  throw Error('不支持此文件操作')
}
