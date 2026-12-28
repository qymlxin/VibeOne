import React, { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'

export function ToolPicker({ tools, names, tabs, root, dismiss, open, select }) {
  const [query, type] = useState('')
  const dialog = useRef()
  const input = useRef()
  useEffect(() => {
    const pane = dialog.current
    pane.showModal()
    input.current.focus()
    return () => pane.close()
  }, [])
  const matches = (...values) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const actions = [...names, 'manager'].filter((name) => matches(name, ...tools[name].slice(1)))
  const existing = tabs.filter((tab) => matches(tab.title, tab.name, tools[tab.name][1]))
  function navigate(event) {
    if (event.isComposing) return
    const buttons = [...dialog.current.querySelectorAll('.tool-options button:enabled')]
    const index = buttons.indexOf(event.target)
    if (event.key === 'ArrowDown' || (event.key === 'Enter' && event.target === input.current)) {
      event.preventDefault()
      buttons[(index + 1) % buttons.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (index === 0) input.current.focus()
      else buttons.at(index < 0 ? -1 : index - 1)?.focus()
    }
  }
  function choose(action) {
    dialog.current.close()
    dismiss()
    action()
  }
  return (
    <dialog
      ref={dialog}
      className="tool-picker"
      aria-label="本机工具选择器"
      onKeyDown={navigate}
      onCancel={dismiss}
    >
      <header>
        <Search />
        <input
          ref={input}
          aria-label="查找工具或标签"
          placeholder="查找工具或标签…"
          value={query}
          maxLength={100}
          onChange={(e) => type(e.target.value)}
        />
        <button onClick={dismiss} aria-label="关闭选择器">
          <X />
        </button>
      </header>
      <div className="tool-options">
        {actions.length > 0 && <small>新开工具</small>}
        {actions.map((name) => {
          const [Icon, label, description] = tools[name]
          const blocked = !root && !['manager', 'browser', 'alerts'].includes(name)
          return (
            <button
              key={name}
              disabled={blocked}
              data-local-terminal={name === 'terminal' ? 'start' : undefined}
              aria-label={'新开 ' + label}
              onClick={() => choose(() => open(name))}
            >
              <Icon />
              <span>
                {label}
                <small>{blocked ? '请先选择工作目录' : description}</small>
              </span>
            </button>
          )
        })}
        {existing.length > 0 && <small>已打开的标签</small>}
        {existing.map((tab) => {
          const [Icon, label] = tools[tab.name]
          return (
            <button key={tab.id} onClick={() => choose(() => select(tab.id))}>
              <Icon />
              <span>
                {tab.title || label}
                <small>{label}</small>
              </span>
            </button>
          )
        })}
        {actions.length === 0 && existing.length === 0 && (
          <p role="status">未找到匹配项。请检查本机插件是否已启用。</p>
        )}
      </div>
      <footer>↑ ↓ 选择 · 在按钮上按 Enter 打开 · Esc 关闭</footer>
    </dialog>
  )
}
