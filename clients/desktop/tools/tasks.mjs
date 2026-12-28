import { createHash, randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { identify, saveJSON, validId } from './roots.mjs'
import { manage } from './operations.mjs'

const stale = '任务记录已变化，请刷新列表'
const scopeOK = (value) =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 1024 &&
  value
    .split('/')
    .every(
      (part) =>
        part &&
        !part.startsWith('.') &&
        part.trim() === part &&
        !/[:\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(part),
    )

function summary({ key, title, scope, started, ended, before, after, changes, retained }) {
  return { key, title, scope, started, ended, before, after, changes, retained }
}

export function taskList(roots, id, canManage) {
  return { records: roots.tasks(id).map(summary), canManage }
}

function reference({ path, dev, ino }) {
  return { path, dev, ino }
}

// Paths are derived exclusively from owner-generated identifiers. Receipts
// bind immutable task files to the local account, project and selected root.
function filename(root, id) {
  if (!validId(root.id) || !validId(id)) throw Error(stale)
  return (
    createHash('sha256')
      .update(root.id + '.' + id)
      .digest('hex') + '.task'
  )
}
function erase(roots, root, key) {
  try {
    unlinkSync(join(roots.dir, filename(root, key)))
  } catch (e) {
    if (e.code !== 'ENOENT') throw Error('本机任务文件清理失败，请检查权限')
  }
}

async function record(context, item) {
  const { root, roots, available, body, confirm, query } = context
  const title = item?.title ?? body?.title?.trim?.()
  const scope = item?.scope ?? body?.scope
  if (
    typeof title !== 'string' ||
    !title ||
    title.length > 60 ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(title) ||
    (scope !== '.' && !scopeOK(scope))
  )
    throw Error('请输入任务名称和有效的相对范围')
  const check = () => {
    const rows = roots.tasks(root.id)
    if (item) {
      const current = rows.find((row) => row.key === item.key)
      if (current?.basis.id !== item.basis.id || current.report) throw Error(stale)
    } else {
      if (rows.some((row) => !row.report)) throw Error('请先结束或移除上一次记录')
      if (rows.length >= 3) throw Error('记录已满，请移除旧记录后重试')
    }
    return rows
  }
  check()
  await confirm({
    message: item ? '结束记录并保存前后差异？' : '开始记录本机任务？',
    detail:
      title +
      '\n' +
      join(root.path, scope) +
      '\n\n读取受信目录内 Git 可见的文件，文本明文仅存本机。可能包含他人的改动或未识别的敏感信息。请先关闭其他写入操作。',
    button: item ? '保存差异' : '开始记录',
  })
  const repository =
    root.repository && available('changes') ? reference(root.repository) : undefined
  const id = randomUUID()
  const slot = filename(root, id)
  let published = false
  try {
    const result = await query(
      item
        ? {
            action: 'finish',
            basis: { slot: filename(root, item.basis.id), digest: item.basis.digest },
            slot,
            repository,
          }
        : { action: 'begin', scope, slot, repository },
    )
    const rows = check()
    const receipt = { id, digest: result.digest }
    const next = item
      ? {
          ...item,
          ended: Date.now(),
          after: result.counts,
          report: receipt,
          changes: result.changes,
          retained: true,
        }
      : {
          key: randomUUID(),
          title,
          scope,
          started: Date.now(),
          before: result.counts,
          basis: receipt,
        }
    const index = roots.taskIndex(root.id)
    const remaining = rows.filter((row) => row.key !== next.key)
    saveJSON(index, [next, ...remaining])
    published = true
    if (item) {
      // Only delete the full baseline after its immutable difference has been
      // committed. If cleanup fails, retain the receipt for explicit removal.
      try {
        erase(roots, root, item.basis.id)
        next.retained = false
        saveJSON(index, [next, ...remaining])
      } catch {
        next.retained = true
      }
    }
    return summary(next)
  } finally {
    if (!published) erase(roots, root, id)
  }
}

async function revert(context, row) {
  const { root, roots, available, body, confirm, read, backup } = context
  const { path, before, after } = row
  if (
    (before?.digest ?? null) !== body.before ||
    (after?.digest ?? null) !== body.after ||
    (before && typeof before.text !== 'string') ||
    (after && typeof after.text !== 'string')
  )
    throw Error('请先核对完整的前后文本')
  if (!before || !after) {
    if (!available('fileops')) throw Error('需先启用文件操作')
    roots.authorize(root.id, 'fileops')
    // Reuse the exact new-file and recovery prompts and never accept paths or
    // replacement text from the renderer.
    return manage({
      root,
      roots,
      confirm,
      read,
      action: before ? 'create' : 'trash',
      body: before ? { path, text: before.text } : { path, original: after.text },
    })
  }
  const verify = async () => {
    const file = await read('file', { path })
    if (file.binary || file.truncated || file.text !== after.text)
      throw Error('当前文件与任务结束时不同，未还原')
    return file
  }
  await verify()
  await confirm({
    message: '将此文件还原到任务开始时？',
    detail:
      join(root.path, path) +
      '\n\n将保留当前版本的本机文本副本，并写回开始时的 ' +
      before.size +
      ' 字节。可能改变扩展属性和访问控制列表，请先保存其他草稿。',
    button: '保留副本并还原',
  })
  const current = await verify()
  backup(current)
  await read('save', { path, original: after.text, text: before.text })
  return { path }
}

export async function task(context) {
  const { roots, root, action, body, read, confirm } = context
  const store = reference(identify(roots.dir))
  const query = (command) => read('task', { store, command })
  if (action === 'begin') return record({ ...context, query })
  const item = roots.tasks(root.id).find((row) => row.key === body?.key)
  if (!item) throw Error(stale)
  if (action === 'finish') return record({ ...context, query }, item)
  if (action === 'discard') {
    await confirm({
      message: '移除这条本机任务记录？',
      detail:
        item.title +
        ' · ' +
        new Date(item.started).toLocaleString() +
        '\n此操作无法撤销。工作目录中的文件不受影响。',
      button: '移除记录',
    })
    const rows = roots.tasks(root.id)
    const current = rows.find((row) => row.key === item.key)
    if (!current || current.basis.id !== item.basis.id || current.report?.id !== item.report?.id)
      throw Error(stale)
    erase(roots, root, current.basis.id)
    if (current.report) erase(roots, root, current.report.id)
    saveJSON(
      roots.taskIndex(root.id),
      rows.filter((row) => row.key !== item.key),
    )
    return true
  }
  if (!item.report) throw Error('任务尚未结束')
  const report = { slot: filename(root, item.report.id), digest: item.report.digest }
  if (action === 'page') {
    if (!Number.isSafeInteger(body.page) || body.page < 0) throw Error('页码无效')
    return query({ action, report, page: body.page })
  }
  if (action === 'detail' || action === 'revert') {
    const row = await query({ action: 'detail', report, path: body.path })
    return action === 'detail' ? row : revert(context, row)
  }
  throw Error('未知本机任务操作')
}
