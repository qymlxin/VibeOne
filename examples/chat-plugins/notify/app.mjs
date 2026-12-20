const title = 'VibeOne · 执行已结束'
const activityLabel = {
  off: '仅当前项目，刷新页面后自动关闭。',
  waiting: '正在读取执行状态…',
  empty: '等待执行开始。',
  observing: '正在观察执行状态。',
  error: '读取失败，等待下一次更新。',
}
const permissionLabel = {
  default: '未授权',
  waiting: '等待授权',
  granted: '已允许',
  denied: '已拒绝',
  unsupported: '不可用',
  failure: '申请失败',
}

function permission() {
  try {
    if (
      globalThis.isSecureContext !== false &&
      typeof globalThis.Notification?.requestPermission === 'function'
    ) {
      const current = Notification.permission
      if (['default', 'granted', 'denied'].includes(current)) return current
    }
  } catch {
    // Some embedded browsers disallow even querying the notification API.
  }
  return 'unsupported'
}

export default {
  apiVersion: '0.1',
  activate({ commands, panels, services: { workbench, ui }, scope }) {
    const h = ui.element
    let disposed = false,
      enabled = false,
      activity = 'off',
      previous,
      release
    let originalTitle,
      current,
      pending,
      failed = false
    const refresh = () => {
      if (!disposed) ui.refresh()
    }

    function clearAlert() {
      if (originalTitle !== undefined && document.title === title) document.title = originalTitle
      originalTitle = undefined
      if (current) {
        const notice = current
        current = undefined
        notice.onerror = null
        try {
          notice.close()
        } catch {
          // The host may have already retired this notification.
        }
      }
    }

    function alertHiddenTab() {
      if (document.visibilityState !== 'hidden') return
      clearAlert()
      const fallback = () => {
        if (!disposed && enabled && document.visibilityState === 'hidden') {
          originalTitle = document.title
          document.title = title
        }
      }
      if (permission() === 'granted') {
        try {
          const notice = new Notification(title)
          current = notice
          notice.onerror = () => {
            if (current === notice) {
              current = undefined
              fallback()
            }
          }
          return
        } catch {
          // A browser may expose permission but reject the non-persistent API.
        }
      }
      fallback()
    }

    function observe() {
      if (!enabled || disposed) return
      let next = activity
      try {
        const rows = workbench.snapshot()?.sessions
        if (Array.isArray(rows)) {
          const active = new Set()
          let ended = false
          for (const row of rows) {
            if (!row?.id || typeof row.id !== 'string' || typeof row.active !== 'boolean')
              throw Error()
            if (row.active) active.add(row.id)
            else if (previous?.has(row.id)) ended = true
          }
          previous = active
          next = active.size ? 'observing' : 'empty'
          if (ended) alertHiddenTab()
        }
      } catch {
        next = 'error'
      }
      if (next !== activity) {
        activity = next
        refresh()
      }
    }

    function stop() {
      enabled = false
      previous = undefined
      activity = 'off'
      clearAlert()
      void release?.()
      release = undefined
    }

    commands.register('run', () => {
      if (disposed) return
      if (enabled) stop()
      else {
        activity = 'waiting'
        try {
          release = workbench.subscribe(observe)
          enabled = true
          observe()
        } catch {
          stop()
          throw Error('无法订阅执行状态，请稍后再试。')
        }
      }
      refresh()
      ui.notify?.(enabled ? '本页执行提醒已开启。' : '本页执行提醒已关闭。')
    })

    function request() {
      if (disposed || pending) return
      failed = false
      if (permission() !== 'default') return refresh()
      const finish = (error) => {
        if (disposed || pending !== attempt) return
        clearTimeout(attempt.timer)
        pending = undefined
        failed = error
        refresh()
      }
      const attempt = { timer: setTimeout(() => finish(true), 30000) }
      pending = attempt
      try {
        Notification.requestPermission().then(
          () => finish(false),
          () => finish(true),
        )
      } catch {
        finish(true)
      }
      refresh()
    }

    function visibility() {
      if (document.visibilityState === 'visible') {
        clearAlert()
        refresh()
      }
    }
    scope.add(() => {
      disposed = true
      clearTimeout(pending?.timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', refresh)
      stop()
    })
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', refresh)

    const row = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      flexWrap: 'wrap',
    }
    panels.register('detail', () => {
      const grant = permission()
      const state = pending ? 'waiting' : failed && grant === 'default' ? 'failure' : grant
      const hint =
        {
          granted: '浏览器允许通知。授权不会自动开启提醒。',
          denied: '将使用标签页标题。可在浏览器的站点设置中重新授权。',
          failure: '授权请求未完成，将使用标签页标题。',
        }[state] ?? '未获授权时，将使用标签页标题提醒。'
      return h(
        'div',
        { style: { display: 'grid', gap: 8 } },
        h(
          'div',
          {
            role: 'status',
            style: {
              display: 'grid',
              gap: 5,
              padding: 12,
              background: 'var(--bg-subtle)',
              borderRadius: 10,
            },
          },
          h(
            'div',
            { style: row },
            h('span', null, '本页提醒'),
            h(
              'span',
              {
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  color: enabled ? 'var(--mint-fg)' : 'var(--fg-muted)',
                },
              },
              h('span', {
                'aria-hidden': true,
                style: { width: 7, height: 7, borderRadius: '50%', background: 'currentColor' },
              }),
              enabled ? '已开启' : '已关闭',
            ),
          ),
          h('small', null, activityLabel[activity]),
        ),
        h('small', null, '只在标签页位于后台时提醒执行结束，隐藏对话内容。'),
        h(
          'div',
          { style: row },
          h('span', { role: 'status' }, '浏览器通知 · ' + permissionLabel[state]),
          h(
            'button',
            {
              type: 'button',
              disabled: !!pending,
              onClick: grant === 'default' ? request : refresh,
              style: { border: '1px solid var(--border-strong)', fontSize: 13 },
            },
            pending ? '等待授权…' : grant === 'default' ? '请求浏览器权限' : '刷新权限',
          ),
        ),
        h(
          'small',
          {
            role: 'status',
            style: state === 'failure' ? { color: 'var(--destructive)' } : undefined,
          },
          hint,
        ),
      )
    })
  },
}
