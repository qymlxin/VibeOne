import React, { useState } from 'react'
import { Bell, BellDot } from 'lucide-react'

function Alerts({ alerts, invoke }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const { ready, watching, pending, ended } = alerts ?? {}
  const unread = pending || ended
  const Icon = unread ? BellDot : Bell
  async function change(action) {
    if (busy) return
    setBusy(true)
    setNote('')
    try {
      if (!(await invoke(action))) setNote('已取消开启。')
    } catch {
      setNote('未能更改提醒，请检查连接后重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="local-alerts" aria-label="本机提醒">
      <h2>
        <Icon aria-hidden />
        本机提醒
      </h2>
      <p>仅显示当前对话中观察到的新待办或执行结束。后台未收到状态更新时可能漏掉变化。</p>
      <div role="status">
        {pending && <strong>有待办</strong>}
        {ended && <strong>执行已结束</strong>}
        <span>
          {!ready
            ? '未连接到可用对话。'
            : !watching
              ? '本次提醒已关闭。'
              : unread
                ? '请回到聊天页核对最新状态。'
                : '观察中，暂无新标记。'}
        </span>
        {ready && note && <span>{note}</span>}
      </div>
      <div className="alert-actions">
        <button
          disabled={busy || !ready}
          onClick={() => change(watching ? 'alerts_stop' : 'alerts_start')}
        >
          {watching ? '停止本次提醒' : '开启本次提醒'}
        </button>
        {watching && (
          <button disabled={busy || !unread} onClick={() => change('alerts_clear')}>
            清除本机标记
          </button>
        )}
      </div>
      <small>
        清除标记不会处理待办。切换对话或断开后自动停止。仅在本机工具和已开启的托盘菜单中显示，不发送系统通知。
      </small>
    </section>
  )
}

export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('alerts', (props) => <Alerts {...props} invoke={services.desktop.invoke} />)
  },
}
