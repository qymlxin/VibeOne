import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './setup.css'
import './connection.css'

const api = window.vibeoneConnection
const issues = {
  address: '请输入 HTTPS 服务地址。仅本机回环可用 HTTP，请移除路径、口令和参数。',
  local: '无法启动本机工作区。请检查 4331 端口是否占用，以及个人目录权限。',
  web: '无法开启浏览器访问。请检查 4331 端口和本机数据目录，确认未从其他窗口打开。',
  remote: '连接失败。请检查地址、网络和服务证书，再试一次。',
  close: '上次工作区未能正常关闭。请检查本机数据和备份，再重新选择。',
  busy: '正在处理上一次连接，请稍后再试。',
  unavailable: '暂时无法打开工作区。请重新启动 VibeOne。',
}
function Connection() {
  const [current, setCurrent] = useState()
  const [remote, setRemote] = useState(false)
  const [address, setAddress] = useState('')
  const [web, setWeb] = useState(false)
  const [remember, setRemember] = useState(false)
  const [keep, setKeep] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const lock = useRef(false)
  const focus = useRef()
  const same = current?.mode === 'local' && !remote && !web
  const disabled = busy || current === undefined
  const invalid = same || (remote ? !address : remember && keep !== 'KEEP')
  const label = remote ? '连接服务' : web ? '开启浏览器访问' : same ? '已在本机运行' : '在本机打开'
  const cancel = () => {
    if (!lock.current) api.cancel()
  }
  useEffect(() => {
    api
      .current()
      .then((value) => {
        focus.current = value ? 'local' : 'connect'
        setCurrent(value)
      })
      .catch(() => warn('unavailable'))
    const escape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  useLayoutEffect(() => {
    if (!busy && focus.current) {
      document.getElementById(focus.current)?.focus()
      focus.current = ''
    }
  })
  function change(toRemote) {
    if (remote === toRemote) return
    setRemote(toRemote)
    setAddress('')
    setWeb(false)
    setRemember(false)
    setKeep('')
    warn('')
    focus.current = toRemote ? 'address' : 'local'
  }
  async function connect(event) {
    event.preventDefault()
    if (lock.current || invalid || disabled) return
    lock.current = true
    setBusy(true)
    warn('')
    const request = remote
      ? { mode: 'remote', address }
      : web
        ? { mode: 'web', keep }
        : { mode: 'local' }
    try {
      const result = await api.select(request)
      if (result.ok) return
      if (result.reason !== 'address' && result.reason !== 'busy') setCurrent(null)
      if (result.reason === 'address' && /[@?#]/.test(address)) setAddress('')
      warn(result.reason)
    } catch {
      warn('unavailable')
    }
    setKeep('')
    focus.current = remote ? 'address' : 'connection-error'
    lock.current = false
    setBusy(false)
  }
  return (
    <main className="connection" aria-labelledby="heading">
      <header>
        <div className="inline">
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="./dark.svg" />
            <img src="./light.svg" alt="" />
          </picture>
          <b>VibeOne</b>
        </div>
        <span className="shortcut">⇧ ⌘ K 切换连接</span>
      </header>
      <form onSubmit={connect}>
        <div className="scroll">
          <h1 id="heading">{current ? '切换连接' : '打开工作区'}</h1>
          {current && (
            <aside id="previous">
              <b>
                当前 ·{' '}
                <bdi>
                  {current.mode === 'remote'
                    ? current.origin
                    : current.mode === 'web'
                      ? '本机 · 浏览器访问'
                      : '本机运行'}
                </bdi>
              </b>
              <p>请先保存草稿。切换会关闭终端、停止本机执行并撤销本次授权。</p>
            </aside>
          )}
          <div className="choices" role="group" aria-label="运行方式">
            <button
              id="local"
              type="button"
              disabled={disabled}
              aria-pressed={!remote}
              onClick={() => change(false)}
            >
              本机运行
            </button>
            <button
              id="remote"
              type="button"
              disabled={disabled}
              aria-pressed={remote}
              onClick={() => change(true)}
            >
              连接远程
            </button>
          </div>
          {remote ? (
            <>
              <label className="input-label" htmlFor="address">
                服务地址
              </label>
              <input
                id="address"
                dir="ltr"
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                maxLength={280}
                aria-invalid={error === 'address'}
                aria-describedby={error ? 'connection-error' : 'server-help'}
                disabled={busy}
                placeholder="https://vibeone.example.com"
                value={address}
                onChange={(event) => {
                  setAddress(event.currentTarget.value)
                  warn('')
                }}
              />
              <p id="server-help">
                只填可信的服务地址，打开后再登录。远程服务无法使用本机智能体和授权。
              </p>
            </>
          ) : (
            <>
              <p className="intro">项目和对话保存在这台 Mac 上。无需另装服务器。</p>
              <label className="option">
                <input
                  type="checkbox"
                  id="web"
                  disabled={disabled}
                  checked={web}
                  onChange={(event) => {
                    setWeb(event.currentTarget.checked)
                    setRemember(false)
                    setKeep('')
                    warn('')
                  }}
                />
                使用本机网页模式，允许浏览器访问
              </label>
              {web && (
                <section className="web-options" aria-label="浏览器访问">
                  <p>
                    在「连接」菜单中打开 <bdi>http://127.0.0.1:4331</bdi>。使用{' '}
                    <bdi>~/VibeOne-personal-v1/owner.key</bdi>{' '}
                    登录。此模式不启用桌面智能体，退出或切换后服务停止。
                  </p>
                  <label className="option">
                    <input
                      id="remember"
                      type="checkbox"
                      checked={remember}
                      disabled={busy}
                      onChange={(event) => {
                        setRemember(event.currentTarget.checked)
                        if (event.currentTarget.checked) focus.current = 'keep'
                        setKeep('')
                        warn('')
                      }}
                    />
                    在本机保留桌面偏好、随手记和看板
                  </label>
                  {remember && (
                    <>
                      <label htmlFor="keep" className="input-label">
                        将以明文保存。输入 KEEP 确认本次保留
                      </label>
                      <input
                        id="keep"
                        type="text"
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        value={keep}
                        placeholder="KEEP"
                        disabled={busy}
                        onChange={(event) => {
                          setKeep(event.currentTarget.value)
                          warn('')
                        }}
                      />
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="alert" tabIndex={-1} id="connection-error">
            {issues[error] ?? issues.unavailable}
          </p>
        )}
        <footer>
          <button className="link" id="cancel" type="button" onClick={cancel} disabled={busy}>
            取消
          </button>
          <button id="connect" className="primary" type="submit" disabled={disabled || invalid}>
            {busy ? (
              <span role="status" id="connecting">
                {remote ? '正在连接…' : '正在打开…'}
              </span>
            ) : (
              label
            )}
          </button>
        </footer>
      </form>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<Connection />)
