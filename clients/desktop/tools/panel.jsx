import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Pencil,
  FolderPlus,
  FilePlus2,
  FolderOpen,
  GitBranch,
  TerminalSquare,
  Globe,
  Settings2,
  PanelRightClose,
  Maximize2,
  Minimize2,
  Sun,
  Moon,
  Search,
  History,
  Archive,
  Columns2,
  GitCompareArrows,
  Image,
  BookOpen,
  BookOpenText,
  Bell,
  BellDot,
  ClipboardList,
  Square,
  X,
  Minus,
  Plus,
} from 'lucide-react'
import { catalog } from 'pinned-panels'
import { AppTab, deliver } from './runtime.jsx'
import { Supplement } from './supplements.jsx'
import { Preferences } from './Preferences.jsx'
import { ToolPicker } from './ToolPicker.jsx'
import '../../../apps/web/chat/palette.css'
import './panel.css'

const tools = {
  files: [FolderOpen, '文件', '浏览与搜索当前目录，手动保存文本产物'],
  editor: [Pencil, '编辑', '编辑文本、预览差异，经本机确认后保存'],
  fileops: [FilePlus2, '操作', '经确认新建文本、打开外部编辑器、移入或还原本机恢复区文件'],
  compare: [GitCompareArrows, '对比', '记录文本快照，比较并经确认还原单个文件'],
  image: [Image, '图片', '查看本机图片的静态预览，缩放或适应窗口'],
  reader: [BookOpenText, '文档', '离线阅读 Markdown、HTML 和 SVG，切换查看源码'],
  skills: [BookOpen, '项目技能', '仅在本人确认后查看当前项目的技能文档，不安装、不运行、不发送'],
  tasks: [ClipboardList, '本机任务', '手动采集 Git 可见文件的前后差异，经逐项确认还原文本'],
  changes: [GitBranch, '变更', '读取本地 Git 状态、补丁与历史'],
  terminal: [TerminalSquare, '终端', '本机用户权限，可访问工作目录以外的文件'],
  browser: [Globe, '网页', '访问 HTTP(S) 网页，使用独立浏览数据'],
  alerts: [Bell, '本机提醒', '单独确认后，仅提示当前对话观察到的新待办和执行结束'],
  search: [Search, '搜索'],
  history: [History, '提交记录'],
  saved: [Archive, '产物'],
  manager: [Settings2, '本机插件'],
}
const extra = { search: 'files', history: 'changes', saved: 'files' }
const api = window.localPanel
function paneGesture(active) {
  window.dispatchEvent(new CustomEvent('vibeone:panel-resize', { detail: { active } }))
}
function Divider({ state, fail }) {
  const drag = useRef()
  const resize = (width, commit = true) =>
    api.call('width', state.epoch, width, commit).catch(() => fail('无法保存面板宽度，请重试。'))
  function stop(cancel = false) {
    const data = drag.current
    if (!data) return
    drag.current = null
    paneGesture(false)
    if (data.next !== undefined) return resize(cancel ? data.previous : data.next, !cancel)
  }
  useEffect(
    () => () => {
      if (drag.current) paneGesture(false)
    },
    [],
  )
  return (
    <div
      className="outer-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整工具宽度"
      title="左右键调整 · Home 收起 · End 展开 · 双击收起"
      tabIndex={0}
      onDoubleClick={() => api.call('toggle')}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
          resize(innerWidth + (e.key === 'ArrowLeft' ? 32 : -32))
        else if (e.key === 'Enter' || e.key === 'Home') api.call('toggle')
        else if (e.key === 'End') resize(2600)
        else return
        e.preventDefault()
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { from: innerWidth + e.screenX, previous: state.preferences.width }
        paneGesture(true)
      }}
      onPointerMove={(e) => {
        const data = drag.current
        if (!data) return
        data.next = data.from - e.screenX
        if (data.next < 180) {
          drag.current = null
          paneGesture(false)
          void api.call('fold', state.epoch).catch(() => fail('无法收起面板，请重试。'))
        } else resize(data.next, false)
      }}
      onPointerCancel={() => stop(true)}
      onLostPointerCapture={() => stop()}
    />
  )
}
function SplitGrip({ value, update }) {
  const [stacked, setStacked] = useState(innerWidth < 740)
  useEffect(() => {
    const measure = () => setStacked(innerWidth < 740)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const resize = (level) => update(Math.min(70, Math.max(30, Math.round(level))))
  useEffect(() => () => paneGesture(false), [])
  return (
    <div
      className="split-grip"
      role="separator"
      aria-label="调整分栏比例"
      aria-orientation={stacked ? 'horizontal' : 'vertical'}
      aria-valuemin={30}
      aria-valuemax={70}
      aria-valuenow={value}
      title="拖动或按方向键调整 · 双击平分"
      tabIndex={0}
      onDoubleClick={() => resize(50)}
      onKeyDown={(event) => {
        const delta = { ArrowUp: -5, ArrowDown: 5, ArrowLeft: -5, ArrowRight: 5 }[event.key]
        if (delta) resize(value + delta)
        else if (event.key === 'Home') resize(30)
        else if (event.key === 'End') resize(70)
        else if (event.key === 'Enter') resize(50)
        else return
        event.preventDefault()
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        paneGesture(true)
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const box = event.currentTarget.parentElement.getBoundingClientRect()
        const fraction = stacked
          ? (event.clientY - box.top) / box.height
          : (event.clientX - box.left) / box.width
        resize(100 * fraction)
      }}
      onLostPointerCapture={() => paneGesture(false)}
    />
  )
}
function Desktop() {
  const [state, set] = useState()
  useEffect(() => {
    let synced = false
    const off = api.listen((kind, ...payload) => {
      if (kind === 'stream') deliver(...payload)
      if (kind === 'state') {
        synced = true
        set(payload[0])
      }
    })
    api.call('state').then((v) => {
      if (!synced) set(v)
    })
    return off
  }, [])
  if (!state) return <p role="status">正在连接本机工具…</p>
  if (!state.hint)
    return (
      <div className="empty">
        请先连接 VibeOne 并打开项目。<button onClick={() => api.call('toggle')}>收起</button>
      </div>
    )
  return <Workspace state={state} key={state.epoch} />
}
function Diagnostics({ state }) {
  const [checking, pending] = useState(false)
  const [message, set] = useState('')
  const count = catalog.filter(({ name }) => state.enabled.includes(name)).length
  async function check() {
    pending(true)
    try {
      const ready = await api.call('check', state.epoch, null, state.current)
      set(ready ? '本机工具可用，目录身份一致' : '本机工具未响应，请重试')
    } catch {
      set('检查失败，请重试或重新关联目录')
    } finally {
      pending(false)
    }
  }
  return (
    <div className="diagnostics">
      <div>
        <b>
          已启用 {count} / {catalog.length}
        </b>
        <small role="status">
          {checking ? '正在检查…' : message || '仅检查工具连接和目录身份'}
        </small>
      </div>
      <button disabled={checking} onClick={check}>
        目录自检
      </button>
    </div>
  )
}
function Workspace({ state }) {
  const { roots, current, enabled, epoch, hint } = state
  const [tabs, edit] = useState([])
  const [active, show] = useState('manager')
  const [companion, pin] = useState()
  const [share, resize] = useState(50)
  const split = active !== 'manager' && !!companion
  const [failure, fail] = useState('')
  const [filter, find] = useState('')
  const [picker, pick] = useState(false)
  const [busy, wait] = useState(false)
  const { theme, accent } = state.preferences
  const dark = theme === 'follow' ? hint.dark : theme === 'dark'
  const root = roots.find((r) => r.id === current)
  const names = [
    ...catalog.filter((app) => enabled.includes(app.name)).map((app) => app.name),
    ...Object.keys(extra).filter((name) => enabled.includes(extra[name])),
  ]
  const filtered = catalog.filter(({ name, manifest }) =>
    [manifest.name, manifest.id, tools[name][2], ...manifest.permissions]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  const bar = useRef()
  useEffect(() => {
    if (!state.visible) pick(false)
  }, [state.visible])
  useEffect(() => {
    function onKey(event) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.target.closest?.('.interactive-terminal')
      )
        return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        pick((current) => !current)
      } else if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault()
        void api.call('toggle')
      } else if (
        event.key === 'Escape' &&
        !picker &&
        state.expanded &&
        !event.target.closest?.('input,textarea,select,[contenteditable]')
      ) {
        event.preventDefault()
        void api.call('expand', epoch)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.expanded, epoch, picker])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.dataset.accent = accent
  }, [dark, accent])
  useEffect(() => {
    bar.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    // Two equal panes can trade positions without triggering ResizeObserver.
    window.dispatchEvent(new Event('resize'))
  }, [active, companion])
  async function perform(action, plugin, id) {
    if (busy) return
    fail('')
    wait(true)
    try {
      await api.call(action, epoch, plugin, id)
      if (action === 'disable') {
        edit((list) => list.filter((t) => (extra[t.name] ?? t.name) !== plugin))
        pin(undefined)
        show('manager')
      }
      return true
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  function open(name, path, key) {
    fail('')
    if (name === 'manager') return show('manager')
    if (name === 'alerts') {
      const existing = tabs.find((tab) => tab.name === name)
      if (existing) return select(existing.id)
    }
    if (tabs.length >= 16) return fail('最多同时打开 16 个标签')
    const id = crypto.randomUUID()
    edit((list) => [...list, { id, name, path, key }])
    show(id)
  }
  function close(id) {
    const left = tabs.filter((t) => t.id !== id)
    if (id === companion || left.length < 2) pin(undefined)
    if (id === active)
      show(left.filter((t) => t.id !== companion).at(-1)?.id ?? left.at(-1)?.id ?? 'manager')
    edit(left)
  }
  function select(id) {
    if (id === companion) pin(active === 'manager' ? undefined : active)
    show(id)
  }
  function moveTab(event, index) {
    const previous = (index + tabs.length - 1) % tabs.length
    const next = (index + 1) % tabs.length
    const target = { ArrowRight: next, ArrowLeft: previous, Home: 0, End: tabs.length - 1 }[
      event.key
    ]
    if (!Number.isInteger(target)) return
    event.preventDefault()
    select(tabs[target].id)
    bar.current.querySelectorAll('button[aria-pressed]')[target]?.focus()
  }
  function toggleSplit() {
    if (split) return pin(undefined)
    pin(active)
    show(tabs.filter((t) => t.id !== active).at(-1).id)
  }
  function launcher(name) {
    const [Icon, label] = tools[name]
    return (
      <button
        key={name}
        data-local-terminal={name === 'terminal' ? 'start' : undefined}
        title={'打开' + label}
        aria-label={'打开' + label}
        disabled={!root && name !== 'browser' && name !== 'alerts'}
        onClick={() => open(name)}
      >
        <Icon />
        {label}
      </button>
    )
  }
  return (
    <div className={'review-app desktop-right-panel ' + (dark ? 'dark' : 'light')}>
      <Divider state={state} fail={fail} />
      <header className="roots">
        <strong>本机</strong>
        <select
          aria-label="工作目录"
          disabled={busy || !roots.length}
          value={current}
          onChange={(e) => perform('select', null, e.target.value)}
        >
          <option disabled value="">
            选择工作目录
          </option>
          {roots.map((r, i) => (
            <option value={r.id} key={r.id}>
              {i + 1} · {r.name}
            </option>
          ))}
        </select>
        <button
          title="添加目录"
          aria-label="添加目录"
          disabled={busy}
          onClick={() => perform('add')}
        >
          <FolderPlus />
        </button>
        <button
          title="解除目录关联，保留文件"
          aria-label="移除目录"
          disabled={!root || busy}
          onClick={() => perform('remove', null, current)}
        >
          <Minus />
        </button>
        <button
          disabled={busy}
          onClick={() => perform('preferences', { theme: dark ? 'light' : 'dark' })}
          aria-label="切换本机外观"
        >
          {dark ? <Sun /> : <Moon />}
        </button>
        <button
          onClick={() => perform('expand')}
          disabled={busy}
          aria-label={state.expanded ? '还原工具宽度' : '展开本机工具'}
          title={state.expanded ? '还原宽度 · Esc' : '展开工具'}
        >
          {state.expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          onClick={() => api.call('toggle')}
          aria-label="收起本机工具"
          title="收起 · ⌘/Ctrl J"
        >
          <PanelRightClose />
        </button>
      </header>
      <nav className="launch-bar">
        <button
          className="new-tool"
          aria-label="查找本机工具"
          title="查找工具或标签 · ⌘/Ctrl K"
          onClick={() => pick(true)}
        >
          <Plus />
        </button>
        <div className="launch">
          {!enabled.length && <small>先在本机插件中启用工具</small>}
          {names.map(launcher)}
        </div>
        {(state.alerts?.pending || state.alerts?.ended) && (
          <button
            className="local-alert-badge"
            aria-label="查看本机提醒"
            title="查看本机提醒"
            onClick={() => open('alerts')}
          >
            <BellDot />
          </button>
        )}
        <button
          aria-label="本机插件"
          title="本机插件"
          aria-pressed={active === 'manager'}
          onClick={() => open('manager')}
        >
          <Settings2 />
          本机插件
        </button>
      </nav>
      {tabs.length > 0 && (
        <nav className="tab-bar">
          <div className="tabs" ref={bar}>
            {tabs.map((t, index) => (
              <span key={t.id} className={split && companion === t.id ? 'pinned' : undefined}>
                <button
                  aria-pressed={t.id === active}
                  onKeyDown={(e) => moveTab(e, index)}
                  onClick={() => select(t.id)}
                >
                  {t.title || tools[t.name][1]}
                </button>
                <button onClick={() => close(t.id)} aria-label={'关闭' + tools[t.name][1]}>
                  <X />
                </button>
              </span>
            ))}
          </div>
          {tabs.length > 1 && active !== 'manager' && (
            <button
              className="split-action"
              aria-label={split ? '恢复单栏' : '并排显示'}
              title={split ? '恢复单栏' : '固定此标签，与上一个标签并排显示'}
              onClick={toggleSplit}
            >
              {split ? <Square /> : <Columns2 />}
              <span>{split ? '单栏' : '分栏'}</span>
            </button>
          )}
        </nav>
      )}
      {failure && (
        <div role="alert">
          {failure}
          <button onClick={() => fail('')}>关闭</button>
        </div>
      )}
      {active === 'manager' && (
        <section className="manager">
          {!root && (
            <div className="start">
              <FolderOpen />
              <h2>{roots.length ? '选择会话的本机目录' : '关联本机工作目录'}</h2>
              <p>文件留在本机。切换目录会关闭当前工具标签，AI 节点继续使用原执行目录。</p>
              <button className="add" disabled={busy} onClick={() => perform('add')}>
                添加工作目录
              </button>
            </div>
          )}
          <h2>本机插件</h2>
          <p>按项目启用，关闭插件会释放对应标签和进程。</p>
          {root && <Diagnostics state={state} />}
          <Preferences
            managed={state.managed}
            initial={state.preferences}
            busy={busy}
            save={(changes) => perform('preferences', changes)}
            report={() => perform('diagnostics')}
            tray={state.tray}
            toggleTray={(enabled) => perform('tray', enabled)}
          />
          <input
            className="plugin-filter"
            type="search"
            aria-label="筛选本机插件"
            placeholder="筛选插件或权限…"
            value={filter}
            onChange={(e) => find(e.target.value)}
          />
          {!filtered.length && <p role="status">没有匹配的本机插件。</p>}
          {filtered.map(({ name, manifest }) => {
            const [Icon, , description] = tools[name]
            const on = enabled.includes(name)
            return (
              <div className="plugin" key={name}>
                <Icon />
                <div>
                  <b>{manifest.name}</b>
                  <small>{description}</small>
                  <details>
                    <summary>权限与版本 · {manifest.version}</summary>
                    <code>{manifest.id}</code>
                    {manifest.permissions.map((scope) => (
                      <code key={scope}>{scope}</code>
                    ))}
                  </details>
                </div>
                <button
                  disabled={busy}
                  aria-label={(on ? '停用' : '启用') + manifest.name}
                  onClick={() => perform(on ? 'disable' : 'enable', name)}
                >
                  {on ? '停用' : '启用'}
                </button>
              </div>
            )
          })}
        </section>
      )}
      <div
        className={split ? 'tab-surface split' : 'tab-surface'}
        hidden={active === 'manager'}
        style={{ '--main-share': share + 'fr', '--side-share': 100 - share + 'fr' }}
      >
        {split && <SplitGrip key="split-grip" value={share} update={resize} />}
        {tabs.map((tab) => {
          const secondary = split && tab.id === companion
          const visible = tab.id === active || secondary
          const git = tab.name === 'changes' || tab.name === 'history'
          const repo = state.repository
          return (
            <section
              className={secondary ? 'pane secondary' : 'pane'}
              key={git ? tab.id + (repo?.id ?? '') : tab.id}
              hidden={!visible}
            >
              {git && (
                <div className="path-line git-link">
                  <small>
                    {repo
                      ? (repo.kind === 'worktree' ? '工作树' : '子模块') + ' · ' + repo.name
                      : '关联工作树或子模块'}
                  </small>
                  <button
                    disabled={busy}
                    onClick={() => perform(repo ? 'unlink' : 'link', 'changes', current)}
                  >
                    {repo ? '解除主仓库关联' : '关联主仓库'}
                  </button>
                </div>
              )}
              {extra[tab.name] ? (
                <Supplement state={state} mode={tab.name} open={open} />
              ) : (
                <AppTab
                  state={state}
                  tab={tab}
                  active={visible && !picker}
                  edit={edit}
                  dark={dark}
                  open={open}
                />
              )}
            </section>
          )
        })}
      </div>
      <footer className="context">
        <span>
          {hint.project}　/　{root?.name ?? '未选目录'}
        </span>
        <span>{busy ? '正在处理…' : '本机 · ⌘/Ctrl J'}</span>
      </footer>
      {picker && (
        <ToolPicker
          tools={tools}
          names={names}
          tabs={tabs}
          root={root}
          dismiss={() => pick(false)}
          open={open}
          select={select}
        />
      )}
    </div>
  )
}
createRoot(document.getElementById('app')).render(<Desktop />)
