import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { validId } from './roots.mjs'

const digest = (text) => createHash('sha256').update(text).digest('hex')

// Request only the operation the native owner is about to present. A renderer
// cannot supply an approved parent, private location or absolute workspace path.
export async function manage({ action, root, body, confirm, read, roots }) {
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
