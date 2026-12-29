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
  sdk: '官方组件不可用或未通过校验。请重新安装相应组件，或重新下载 VibeOne。',
  component: '组件目录不可用。请检查个人数据目录权限后重试。',
  install: '安装未完成。请确认网络能访问 npm 公共仓库，并预留至少 1.5 GB 空间。',
  cancel: '已取消安装。仍然可以使用 Codex。',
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
  const [component, update] = useState(),
    [confirm, confirmRemove] = useState(false),
    [hasKey, keyState] = useState('empty')
  const pending = useRef(''),
    focus = useRef('enable'),
    input = useRef()
  const active = view?.active
  function clear() {
    requestWrite(false)
    if (input.current) input.current.value = ''
    keyState('empty')
    confirmRemove(false)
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
        focus.current = result?.reason === 'cancel' ? 'install' : 'issue'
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
      if (pending.current === 'install') void api.cancel()
      else close()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('pagehide', clear)
    }
  }, [])
  useLayoutEffect(() => {
    if (busy === 'install') document.getElementById('cancel')?.focus()
    if (busy || !focus.current) return
    const id = active && focus.current === 'enable' ? 'skip' : focus.current
    focus.current = ''
    if (id === 'refresh' || id === 'enable') document.querySelector('.scroll').scrollTop = 0
    const target =
      id === 'details'
        ? document.querySelector('#details input,#details button')
        : document.getElementById(id)
    if (!target || target.disabled) document.getElementById('skip')?.focus()
    else target.focus()
  }, [busy, view, component, issue, active])
  function details() {
    clear()
    warn('')
    expand(!expanded)
    if (!expanded) {
      update(undefined)
      void action('inspect', api.inspect, (value) => update(value), 'details')
    }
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
        update(undefined)
      })
      return
    }
    const key = input.current?.value || undefined
    clear()
    void action('start', () => api.start(codex, key, write), close)
  }
  function setFolder(folder) {
    show({ ...view, folder })
  }
  function remove() {
    clear()
    void action('remove', api.remove, update, 'install')
  }
  const valid = active || ((codex || hasKey === 'ready') && hasKey !== 'invalid' && !confirm)
  const claude = component === 'ready'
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
              <label className="line">
                <span className="tile" aria-hidden="true">
                  ›_
                </span>
                <span className="fill">
                  <b>Codex</b>
                  <Detected value={view.detected.codex} />
                  <span className="caption">由官方运行时使用本机认证，首次发送时验证。</span>
                </span>
                {active ? (
                  <span className="status">{active.codex ? '已启用' : '未启用'}</span>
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
              </label>
              <details className="help">
                <summary>如何登录 Codex？</summary>
                <p>
                  请先在官方 Codex 中登录。使用终端时可运行 <code>codex login</code>
                  。即使未检测到命令，内置的官方运行时仍可使用默认登录。此处不检查账号或额度。
                </p>
              </details>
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
              {expanded && !active && (
                <div className="extra" id="details" tabIndex={-1}>
                  {busy === 'inspect' ? (
                    <p role="status">正在核验官方组件…</p>
                  ) : busy === 'install' ? (
                    <div className="row">
                      <p role="status">正在下载和校验，可能需要几分钟…</p>
                      <button id="cancel" className="link" onClick={() => void api.cancel()}>
                        取消安装
                      </button>
                    </div>
                  ) : busy === 'remove' ? (
                    <p role="status">正在移除组件…</p>
                  ) : !component ? (
                    <button
                      className="link"
                      onClick={() => void action('inspect', api.inspect, update, 'details')}
                    >
                      重新核验
                    </button>
                  ) : (
                    <>
                      {!claude && (
                        <>
                          {component === 'repair' && (
                            <p>已安装的版本与当前应用不符，请重新安装。</p>
                          )}
                          <p>
                            通过 npm 公共仓库安装官方 Claude Agent SDK 及依赖。请预留 1.5 GB
                            空间，使用前请确认适用 Anthropic 商业条款。
                          </p>
                          <button
                            className="link"
                            id="install"
                            disabled={!!busy || confirm}
                            onClick={() => void action('install', api.install, update, 'key')}
                          >
                            {component === 'repair' ? '重新联网安装' : '联网安装组件'}
                          </button>
                        </>
                      )}
                      {claude && (
                        <>
                          <label htmlFor="key">本次运行的 API Key</label>
                          <input
                            ref={input}
                            type="password"
                            id="key"
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            disabled={!!busy || confirm}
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
                            {!codex ? '仅启用 Claude 时，请在工作台创建 Claude Code 成员。' : ''}
                          </p>
                        </>
                      )}
                      {(claude || component === 'repair') &&
                        (confirm ? (
                          <div className="row wrap">
                            <p>只移除这台电脑上的 VibeOne 可选组件。</p>
                            <button onClick={() => confirmRemove(false)}>取消</button>
                            <button className="alert" onClick={remove}>
                              确认移除
                            </button>
                          </div>
                        ) : (
                          <button
                            className="link subtle"
                            disabled={!!busy}
                            onClick={() => {
                              clear()
                              confirmRemove(true)
                            }}
                          >
                            移除组件
                          </button>
                        ))}
                    </>
                  )}
                </div>
              )}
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
          ) : write ? (
            <>
              <strong>请先提交或备份。</strong>
              {codex ? 'Codex 可新增、修改和删除文件，不逐文件询问。' : ''}
              {hasKey === 'ready' ? 'Claude Code 的写入需逐次确认。' : ''}
            </>
          ) : (
            <>
              <strong>发送消息可能产生费用。</strong>
              {codex ? 'Codex 会沿用本机配置和已配置的工具。' : ''}不会自动发送旧消息。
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
