// An already-built, independently installable App. It only needs the 0.1 context.
export default {
  apiVersion: '0.1',
  activate(ctx) {
    const current = () => ctx.services.workbench.snapshot()
    ctx.panels.register('progress', () => {
      const item = current()
      if (!item) return null
      const label = ctx.config.caption || '验收标准'
      const tasks = ctx.config.showTasks
        ? '任务完成 ' + item.completed + ' / ' + item.total + ' · '
        : ''
      return tasks + label + ' ' + item.passed + ' / ' + item.criteria
    })
    ctx.commands.register('inspect', () => {
      const item = current()
      if (!item) return
      const left = item.total - item.completed
      const pending = item.criteria - item.passed
      ctx.services.ui.notify(
        !item.total
          ? '尚未拆解任务'
          : left || pending
            ? '待完成 ' + left + ' 项任务，待验收 ' + pending + ' 项标准'
            : '任务和验收证据已齐备，发布仍需人工确认',
      )
    })
  },
}
