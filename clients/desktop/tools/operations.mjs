import { join } from 'node:path'

// Request only the operation the native owner is about to present. A renderer
// cannot supply an approved parent, private location or absolute workspace path.
export async function manage({ action, root, body, confirm, read }) {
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
  throw Error('不支持此文件操作')
}
