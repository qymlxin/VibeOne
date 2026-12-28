import React, { useEffect, useState } from 'react'
import { editable, preferences } from './preferences.mjs'
import { hostNotice } from './diagnostics.mjs'
import { catalog } from 'pinned-panels'

const installed = (name) => catalog.some((item) => item.name === name)

export function Preferences({ initial, busy, save, report, tray, toggleTray, managed }) {
  const [draft, edit] = useState(initial)
  const [waiting, pending] = useState(false)
  const [message, status] = useState('')
  useEffect(() => edit((previous) => ({ ...previous, theme: initial.theme })), [initial.theme])
  const set = (name, value) => {
    edit({ ...draft, [name]: value })
    status('')
  }
  const number = (name, label, min, max) => (
    <label>
      {label}
      <input
        type="number"
        required
        value={draft[name]}
        min={min}
        max={max}
        onChange={(e) => set(name, e.target.value === '' ? '' : Number(e.target.value))}
      />
    </label>
  )
  const check = (name, label) => (
    <label>
      {label}
      <input type="checkbox" checked={draft[name]} onChange={(e) => set(name, e.target.checked)} />
    </label>
  )
  async function submit(event) {
    event.preventDefault()
    const changes = Object.fromEntries(
      Object.entries(draft).filter(
        ([key, value]) => editable(key, installed) && initial[key] !== value,
      ),
    )
    if (await save(changes)) status('已保存偏好')
  }
  return (
    <details className="workspace-preferences">
      <summary>本机偏好设置</summary>
      <form onSubmit={submit}>
        <label>
          本机外观
          <select value={draft.theme} onChange={(e) => set('theme', e.target.value)}>
            <option value="follow">跟随聊天</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label>
          强调色
          <select value={draft.accent} onChange={(e) => set('accent', e.target.value)}>
            <option value="blue">蓝色</option>
            <option value="teal">青色</option>
            <option value="violet">紫色</option>
          </select>
        </label>
        {installed('terminal') && (
          <>
            {number('fontSize', '终端字号', 10, 24)}
            {number('scrollback', '终端历史行数', 500, 50000)}
            {check('cursorBlink', '终端光标闪烁')}
          </>
        )}
        {installed('files') && check('filesTree', '默认显示文件树')}
        {installed('changes') && check('changesTree', '默认显示变更列表')}
        <small>仅当前账号和项目。终端与目录选项用于新标签。</small>
        <div className="controls">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              edit(preferences())
              status('保存后恢复默认设置')
            }}
          >
            恢复默认
          </button>
          <button disabled={busy} className="save-prefs">
            保存偏好
          </button>
        </div>
        {message && <small role="status">{message}</small>}
      </form>
      <div className="desktop-mode">
        <div className="controls">
          <b>关闭时收起</b>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              pending(true)
              try {
                await toggleTray(!tray)
              } finally {
                pending(false)
              }
            }}
          >
            {tray ? '停用收起' : '启用收起'}
          </button>
        </div>
        <small role="status">
          {waiting
            ? '等待本机确认…'
            : (tray ? '仅当前账号和项目，本次运行有效。' : '当前关闭即退出。') +
              hostNotice(managed)}
        </small>
        <button type="button" disabled={busy} onClick={report}>
          查看桌面诊断
        </button>
      </div>
    </details>
  )
}
