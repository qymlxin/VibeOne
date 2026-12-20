// No imports, model credentials, worker URLs or model transports. The host
// constrains every request to the current project and revision.
const names = { codex: 'Codex', claude: 'Claude Code' }
const status = {
  queued: '排队中',
  running: '评审中',
  cancelling: '正在取消',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '执行失败',
  succeeded: '已完成',
}
export default {
  apiVersion: '0.1',
  activate(ctx) {
    const { ui, invokeWorker } = ctx.services
    const h = ui.element
    let version = 0,
      timer,
      view,
      message,
      busy = false
    function reset() {
      ++version
      clearTimeout(timer)
      view = null
      message = ''
      busy = false
    }
    ctx.scope.add(reset)
    async function update(action, input) {
      if (busy) return
      const stamp = version
      clearTimeout(timer)
      message = ''
      busy = true
      ui.refresh()
      try {
        if (action) await invokeWorker(action, input)
        if (stamp !== version) return
        const next = await invokeWorker('review.status')
        if (stamp !== version) return
        view = next
        if (view.runs.some((r) => ['queued', 'running', 'cancelling'].includes(r.status)))
          timer = setTimeout(() => update(), 4000)
      } catch (e) {
        if (stamp === version) {
          view = null
          message =
            e instanceof Error && !(e instanceof TypeError)
              ? e.message
              : '连接失败，请检查网络后重试'
        }
      } finally {
        if (stamp === version) {
          busy = false
          ui.refresh()
        }
      }
    }
    ctx.hooks.on('requirement.changed', (item) => {
      reset()
      if (item) return update()
    })
    const button = (text, action, input) =>
      h(
        'button',
        { type: 'button', className: 'link', disabled: busy, onClick: () => update(action, input) },
        text,
      )
    ctx.panels.register('review', () => {
      if (message) return h('div', null, h('p', { role: 'alert' }, message), button('刷新状态'))
      if (!view) return '正在读取执行器状态…'
      if (!view.dailyLimit) return '仅开发、评审和管理员可使用。'
      const item = ctx.services.workbench.snapshot()
      const current = view.runs[0]
      const summary = current?.summary
      const caption = !view.engines.length
        ? '执行器离线。可继续人工评审。'
        : !view.remaining
          ? '今日额度已用完。'
          : !['review', 'codeReview'].includes(item?.stage)
            ? '设计或代码评审阶段可申请。'
            : '仅提供建议，仍需人工审批。'
      return h(
        'div',
        { 'aria-busy': busy },
        h('small', null, '只读 · 今日剩余 ' + view.remaining + ' / ' + view.dailyLimit + ' 次'),
        h('p', null, caption),
        current &&
          h(
            'div',
            null,
            h(
              'strong',
              null,
              names[current.engine] +
                ' · 版本 ' +
                current.revision +
                ' · ' +
                status[current.status],
            ),
            current.revision !== view.version && h('p', null, '这条记录来自历史版本。'),
            current.status === 'running' && current.steps.length > 0
              ? h('p', null, current.steps.at(-1).text)
              : null,
            summary && h('p', { className: 'cluster-prose' }, summary),
            current.canCancel && button('取消评审', 'review.cancel', current.id),
          ),
        ...(view.canQueue
          ? view.engines.map((e) => button('请 ' + names[e] + ' 评审', 'review.queue', e))
          : []),
        button('刷新状态'),
      )
    })
  },
}
