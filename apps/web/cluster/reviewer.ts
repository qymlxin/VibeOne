import type { Json } from '../../../packages/plugin-sdk/src/protocol.ts'
import { request } from '../src/api.ts'

/** Only the selected revision can be submitted. Neither URLs, raw commands
 * nor credentials cross this bridge. The service enforces project grants. */
export function reviewer(project: string, selected: () => Json) {
  const root = '/api/projects/' + encodeURIComponent(project)
  let pending: { body: string; key: string } | undefined
  let writing = false
  let cancellable = new Set<string>()
  let viewed: Json = null
  return async (action: string, input?: Json): Promise<Json> => {
    const item = selected()
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !('version' in item)
    )
      throw Error('请选择当前需求')
    if (action === 'review.status') {
      const view = await request<{ version: number; runs: { id: string; canCancel: boolean }[] }>(
        root + '/requirements/' + encodeURIComponent(item.id) + '/assistance',
      )
      if (item !== selected() || item.version !== view.version) throw Error('需求已变化，请刷新')
      viewed = item
      cancellable = new Set(view.runs.filter((r) => r.canCancel).map((r) => r.id))
      return view
    }
    if (writing || viewed !== item || !navigator.userActivation.isActive)
      throw Error('请在当前需求中确认操作')
    let command
    if (action === 'review.queue' && (input === 'codex' || input === 'claude')) {
      const engine = input === 'codex' ? 'Codex' : 'Claude Code'
      if (
        !window.confirm(
          '请 ' +
            engine +
            ' 只读评审 ' +
            item.id +
            ' 的版本 ' +
            item.version +
            '？\n执行器将处理需求、方案、验收内容和已授权仓库，可能产生费用。建议仍需人工核对。',
        )
      )
        return null
      command = {
        type: 'run.queue',
        id: item.id,
        version: item.version,
        engine: input,
        role: 'reviewer',
      }
    } else if (action === 'review.cancel' && typeof input === 'string' && cancellable.has(input)) {
      command = { type: 'run.cancel', id: input }
    } else throw Error('无权执行该操作')
    const body = JSON.stringify(command)
    if (pending?.body !== body) pending = { body, key: crypto.randomUUID() }
    writing = true
    try {
      const receipt = await request<Json>(root + '/commands', command, 'POST', pending.key)
      pending = undefined
      return receipt
    } finally {
      writing = false
    }
  }
}
