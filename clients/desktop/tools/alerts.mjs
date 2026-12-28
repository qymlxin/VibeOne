// Owned by the offline desktop main process. Store the latest boolean sample
// and two indicators only. No polling, notification API, payload or persistence.
export function localAlerts() {
  let running, waiting
  let watching = false,
    pending = false,
    ended = false,
    confirming = false,
    version = 0

  function clear() {
    pending = false
    ended = false
  }
  function stop() {
    version++
    watching = false
    clear()
  }
  function reset() {
    stop()
    running = waiting = undefined
  }

  function observe(sample) {
    if (typeof sample?.running !== 'boolean') {
      reset()
      return
    }
    const task = sample.running
    const inbox =
      typeof sample.waiting === 'boolean' && (task || !sample.waiting) ? sample.waiting : undefined
    if (watching) {
      if (running === true && !task) ended = true
      if (inbox !== true) pending = false
      else if (waiting === false) pending = true
    }
    running = task
    waiting = inbox
  }
  const snapshot = () => ({ ready: running !== undefined, watching, pending, ended })

  async function act(action, params, current, confirm) {
    if (
      !current() ||
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Object.keys(params).length
    )
      throw Error('本机提醒请求无效')
    if (action === 'alerts_stop') {
      stop()
      return true
    }
    if (action === 'alerts_clear' && watching) {
      clear()
      return true
    }
    if (action !== 'alerts_start' || watching || confirming || running === undefined)
      throw Error('请先确认当前对话可用')
    const initial = version
    confirming = true
    try {
      const approved = await confirm({
        message: '为当前对话开启本机提醒？',
        detail:
          '仅在本机工具和已开启的托盘菜单显示「有待办」或「执行已结束」。不会申请系统通知权限。切换对话或断开后自动停止。后台未收到状态更新时可能漏掉变化。',
        button: '开启提醒',
      })
      if (approved !== true || initial !== version || !current() || running === undefined)
        return false
      // The last observation when the owner approved is the baseline. Never
      // replay transitions that occurred while the dialog was open.
      watching = true
      return true
    } finally {
      confirming = false
    }
  }
  return { observe, snapshot, act, reset, stop }
}
