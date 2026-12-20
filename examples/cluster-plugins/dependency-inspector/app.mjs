function inspect(tasks) {
  const remaining = new Set(tasks.filter((t) => t.status !== 'done').map((t) => t.id))
  const ready = [],
    unblocks = new Map()
  for (const task of tasks) {
    if (!remaining.has(task.id)) continue
    const pending = task.dependencies.filter((id) => remaining.has(id))
    if (!pending.length) ready.push(task.id)
    if (pending.length === 1) unblocks.set(pending[0], (unblocks.get(pending[0]) ?? 0) + 1)
  }
  ready.sort((a, b) => (unblocks.get(b) ?? 0) - (unblocks.get(a) ?? 0))
  return { blocked: remaining.size - ready.length, ready, unblocks }
}
export default {
  apiVersion: '0.1',
  activate(ctx) {
    const summary = () => inspect(ctx.services.workbench.snapshot()?.tasks ?? [])
    ctx.panels.register('dependencies', () => {
      const { blocked, ready } = summary()
      return (
        '等待前置任务 ' +
        blocked +
        ' 项' +
        (ctx.config.showReady ? ' · 可以推进 ' + ready.length + ' 项' : '')
      )
    })
    ctx.commands.register('next', () => {
      const { ready, unblocks } = summary()
      ctx.services.ui.notify(
        ready.length
          ? '建议推进 ' + ready[0] + '，可直接解除 ' + (unblocks.get(ready[0]) ?? 0) + ' 项阻塞'
          : '当前没有可推进的任务',
      )
    })
  },
}
