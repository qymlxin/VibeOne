import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './setup.css'

const api = window.localAgents
const reasons = {
  offline: '本机执行已断开。请重新检测，再尝试启用。',
  project: '项目已变化。请返回工作台，确认项目后重新打开。',
  workspace: '目录不可用。请使用专用空白目录，或选取没有密钥、环境文件和链接的独立 Git 工作副本。',
  invalid: '请至少启用一个智能体，并核对填写的开发者 API Key。',
  busy: '已有操作正在进行，请稍后重新检测。',
  sdk: '本机程序或 SDK 未通过校验。请重新检测，确认安装路径与应用完整。',
  missing: '未找到可信的本机程序，或程序已更新。请重新检测后再启用。',
  install: '无法打开官方安装指南，请检查默认浏览器。',
  cancel: '操作已取消。',
  declined: '已取消写入授权，未启用智能体。',
}
function Detected({ value }) {
  return <span className={'status' + (value ? ' ok' : '')}>{value ? '已检测到' : '未检测到'}</span>
}
function Header({ refresh, busy }) {
  return (
    <header>
      <div className="inline">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcSet="./dark.svg" />
          <img src="./light.svg" alt="" />
        </picture>
        <b>VibeOne</b>
        <span>本机模式</span>
      </div>
      <button id="refresh" className="link" onClick={refresh} disabled={!!busy}>
        {busy === 'status' ? '检测中…' : '重新检测'}
      </button>
    </header>
  )
}
const prevent = (event) => event.preventDefault()
function Setup() {
  const [view, show] = useState(),
    [busy, wait] = useState('status'),
    [issue, warn] = useState('')
  const [codex, toggle] = useState(true),
    [expanded, expand] = useState(false),
    [write, requestWrite] = useState(false)
  const [hasKey, keyState] = useState('empty')
  const pending = useRef(''),
    focus = useRef('enable'),
    input = useRef()
  const active = view?.active
  function clear() {
    requestWrite(false)
    if (input.current) input.current.value = ''
    keyState('empty')
  }
  function close() {
    clear()
    api.close()
  }
  async function action(name, run, then, next = 'enable') {
    if (pending.current) return
    pending.current = name
    requestWrite(false)
    warn('')
    wait(name)
    try {
      const result = await run()
      if (result?.ok) {
        then(result.value)
        focus.current = next
      } else {
        warn(result?.reason || 'offline')
        focus.current = 'issue'
      }
    } catch {
      warn('offline')
      focus.current = 'issue'
    } finally {
      pending.current = ''
      wait('')
    }
  }
  function refresh() {
    clear()
    expand(false)
    return action('status', api.status, show, 'refresh')
  }
  useEffect(() => {
    action('status', api.status, show)
    api.onStop(() => {
      clear()
      expand(false)
      void action(
        'status',
        api.status,
        (value) => {
          show(value)
          warn('offline')
        },
        'issue',
      )
    })
    const escape = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('pagehide', clear)
    }
  }, [])
  useLayoutEffect(() => {
    if (busy || !focus.current) return
    const id = active && focus.current === 'enable' ? 'skip' : focus.current
    focus.current = ''
    if (id === 'refresh' || id === 'enable') document.querySelector('.scroll').scrollTop = 0
    const target = document.getElementById(id)
    if (!target || target.disabled) document.getElementById('skip')?.focus()
    else target.focus()
  }, [busy, view, expanded, issue, active])
  function details() {
    clear()
    warn('')
    expand(!expanded)
    focus.current = expanded ? 'expand' : 'key'
  }
  function guide(engine, name) {
    return (
      <button
        className="link"
        id={'install-' + engine}
        aria-label={'安装 ' + name + '（官方指南）'}
        disabled={!!busy}
        onClick={() =>
          void action(
            'guide',
            () => api.guide(engine),
            () => {},
            'install-' + engine,
          )
        }
      >
        安装指南 <span aria-hidden="true">↗</span>
      </button>
    )
  }
  function checkKey(event) {
    requestWrite(false)
    const raw = event.currentTarget.value
    keyState(
      !raw
        ? 'empty'
        : raw.length >= 32 && raw.length <= 4096 && /^sk-ant-api[0-9]+-[\x21-\x7e]+$/.test(raw)
          ? 'ready'
          : 'invalid',
    )
  }
  function start() {
    if (active) {
      clear()
      void action('stop', api.stop, (value) => {
        show(value)
        toggle(true)
        expand(false)
      })
      return
    }
    const key = input.current?.value || undefined
    clear()
    void action('start', () => api.start(useCodex, key, write), close)
  }
  function setFolder(folder) {
    show({ ...view, folder })
  }
  const useCodex = !!view?.detected.codex && codex
  const valid = active || ((useCodex || hasKey === 'ready') && hasKey !== 'invalid')
  return (
    <main aria-label="本机智能体设置">
      <Header refresh={refresh} busy={busy} />
      <div className="scroll">
        <h1>{active ? '已启用本机执行' : '本机智能体'}</h1>
        {!view ? (
          <p role="status">{busy ? '正在检测本机程序…' : '未能读取当前项目。'}</p>
        ) : (
          <>
            <p id="summary">
              <bdi>{view.name}</bdi>
              {view.current
                ? ' · 仅处理本次启用后发送的新消息。'
                : ' · 正在服务其他项目。停用后可为当前项目启用。'}
            </p>
            <h2>{active ? '本次启用状态' : '选择智能体'}</h2>
            <section className="block" aria-label="智能体">
              <div className="line">
                <span className="tile" aria-hidden="true">
                  ›_
                </span>
                <div className="fill">
                  <b>Codex</b>
                  <Detected value={view.detected.codex} />
                  <p>由官方程序使用本机登录，发送时验证。</p>
                </div>
                {active ? (
                  <span className="status">{active.codex ? '已启用' : '未启用'}</span>
                ) : !view.detected.codex ? (
                  guide('codex', 'Codex')
                ) : (
                  <input
                    type="checkbox"
                    id="codex"
                    aria-label="启用 Codex"
                    checked={codex}
                    disabled={!!busy}
                    onChange={(event) => {
                      requestWrite(false)
                      toggle(event.currentTarget.checked)
                    }}
                  />
                )}
              </div>
              <div className="line">
                <span className="tile neutral" aria-hidden="true">
                  C
                </span>
                <div className="fill">
                  <b>Claude Code</b>
                  <Detected value={view.detected.claude} />
                  <p>仅用本人的 API Key，不使用订阅登录。</p>
                </div>
                {active ? (
                  <span className="status">{active.claude ? '已启用' : '未启用'}</span>
                ) : !view.detected.claude ? (
                  guide('claude', 'Claude Code')
                ) : (
                  <button
                    className="link"
                    id="expand"
                    disabled={!!busy}
                    aria-label="设置 Claude Code"
                    aria-expanded={expanded}
                    aria-controls="details"
                    onClick={details}
                  >
                    {expanded ? '收起' : '设置'}
                  </button>
                )}
              </div>
              {expanded && view.detected.claude && !active && (
                <div className="extra" id="details">
                  <label htmlFor="key">本次运行的 API Key</label>
                  <input
                    ref={input}
                    type="password"
                    id="key"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={!!busy}
                    placeholder="填写后启用 Claude Code"
                    onChange={checkKey}
                    aria-invalid={hasKey === 'invalid'}
                    aria-describedby="key-note"
                    onCopy={prevent}
                    onCut={prevent}
                    onDragStart={prevent}
                    onDrop={prevent}
                  />
                  <p id="key-note" className={hasKey === 'invalid' ? 'alert' : ''}>
                    请使用 Claude Console 的开发者 API Key，不要粘贴登录凭据。
                    {!useCodex ? '仅启用 Claude 时，请在工作台创建 Claude Code 成员。' : ''}
                  </p>
                </div>
              )}
              {!active && !!view.detected.codex !== !!view.detected.claude && (
                <p className="hint">按官方指南自行安装后，点「重新检测」。也可以稍后设置。</p>
              )}
              <details className="help" id="detected">
                <summary id="paths">本机路径与登录说明</summary>
                {view.detected.codex && (
                  <p>
                    Codex · <bdi>{view.detected.codex}</bdi>
                  </p>
                )}
                {view.detected.claude && (
                  <p>
                    Claude Code · <bdi>{view.detected.claude}</bdi>
                  </p>
                )}
                <p>
                  仅检测程序，不检查登录或额度。请在终端运行 <code>codex login</code> 登录
                  Codex。Claude Code 需要本次使用的开发者 API Key。
                </p>
              </details>
            </section>
            <h2>工作目录</h2>
            <section className="block" aria-label="工作目录">
              <div className="line">
                <div className="fill">
                  <b id="folder">
                    <bdi>{view.folder || '专用空白目录'}</bdi>
                  </b>
                  <p id="mode">
                    {active
                      ? active.edit
                        ? '本次可修改代码'
                        : '本次只读'
                      : write
                        ? '等待本机确认'
                        : '只读 · 选择你信任的 Git 工作副本'}
                  </p>
                </div>
                {!active && (
                  <div className="folder-actions">
                    <button
                      className="link"
                      id="choose"
                      disabled={!!busy}
                      onClick={() => void action('choose', api.choose, setFolder, 'choose')}
                    >
                      选取目录
                    </button>
                    {view.folder && (
                      <button
                        className="link subtle"
                        disabled={!!busy}
                        onClick={() => void action('reset', api.reset, setFolder, 'choose')}
                      >
                        恢复空白
                      </button>
                    )}
                  </div>
                )}
              </div>
              {!active && view.folder && (
                <label className="permit">
                  <input
                    type="checkbox"
                    id="write"
                    checked={write}
                    disabled={!!busy}
                    aria-labelledby="write-label"
                    aria-describedby="write-note"
                    onChange={(event) => {
                      warn('')
                      requestWrite(event.currentTarget.checked)
                    }}
                  />
                  <span className="fill">
                    <b id="write-label">本次允许修改代码</b>
                    <span className="caption" id="write-note">
                      启用前需本机确认。切换目录或权限后，请新建对话。
                    </span>
                  </span>
                </label>
              )}
            </section>
          </>
        )}
      </div>
      {view && (
        <p className="notice">
          {active ? (
            active.edit ? (
              '停用会中断执行并撤销授权，已写入的内容不会自动恢复。'
            ) : (
              '停用会中断当前执行并撤销授权。上次排队的消息需手动处理。'
            )
          ) : !view.detected.codex && !view.detected.claude ? (
            '安装后点「重新检测」，或点「稍后设置」直接进入工作台。'
          ) : write ? (
            <>
              <strong>请先提交或备份。</strong>
              {useCodex ? 'Codex 可新增、修改和删除文件，不逐文件询问。' : ''}
              {hasKey === 'ready' ? 'Claude Code 的写入需逐次确认。' : ''}
            </>
          ) : (
            <>
              <strong>发送消息可能产生费用。</strong>
              {useCodex ? 'Codex 会沿用本机配置和已配置的工具。' : ''}不会自动发送旧消息。
            </>
          )}
        </p>
      )}
      {issue && (
        <p
          role={issue === 'cancel' || issue === 'declined' ? 'status' : 'alert'}
          id="issue"
          tabIndex={-1}
          className={issue === 'cancel' || issue === 'declined' ? '' : 'alert'}
        >
          {reasons[issue] ?? reasons.offline}
        </p>
      )}
      <footer>
        <button id="skip" onClick={close}>
          {active ? '返回工作台' : '稍后设置'}
        </button>
        <button
          className={'primary' + (active ? ' stop' : '')}
          id="enable"
          onClick={start}
          disabled={!!busy || !view || !valid}
        >
          {busy === 'start'
            ? '正在启用…'
            : busy === 'stop'
              ? '正在停用…'
              : active
                ? '停用智能体'
                : write
                  ? '核对写入权限'
                  : '启用并进入'}
        </button>
      </footer>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<Setup />)
