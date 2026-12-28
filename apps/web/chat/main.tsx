import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ArrowRight, LockKeyhole } from 'lucide-react'
import { Host, HostError, type Profile } from './host.ts'
import { Brand, usePref } from './ui.tsx'
import { useThemeSync } from './appearance.ts'
import { DeviceEntry } from './devices.tsx'
import './style.css'
import './navigation.css'
type Connection = {
  host: Host
  profile: Profile
  cache: QueryClient
  Workspace: typeof import('./workspace.tsx').Workspace
}
function App() {
  const [connection, set] = useState<Connection>()
  const [loading, load] = useState(false)
  const [missing, resourceError] = useState(false)
  const [busy, wait] = useState(false),
    [error, warn] = useState('')
  const [theme, changeTheme] = usePref('theme', 'system'),
    [accent, changeAccent] = usePref('accent', '#3564f5')
  useThemeSync(theme, accent)
  function disconnect(c: Connection, reason = '') {
    c.cache.clear()
    set((current) => (current === c ? undefined : current))
    warn(reason)
  }
  async function login(form: HTMLFormElement) {
    const key = String(new FormData(form).get('key') ?? '').trim()
    if (!key || busy) return
    wait(true)
    resourceError(false)
    warn('')
    let current: Connection | undefined
    const host = new Host(key, () => {
      if (current) disconnect(current, '访问密钥已失效，请重新连接。')
    })
    try {
      const profile = await host.me()
      if (!profile.projects?.[0]) {
        warn('暂无可访问的项目，请联系 Host 管理员。')
        return
      }
      form.reset()
      load(true)
      const view = await import('./workspace.tsx').catch(() => undefined)
      if (!view) {
        resourceError(true)
        warn('工作台资源加载失败。请检查网络并重新加载页面。')
        return
      }
      current = {
        Workspace: view.Workspace,
        profile,
        host,
        cache: new QueryClient({
          defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, gcTime: 60000 } },
        }),
      }
      set(current)
    } catch (e) {
      warn(e instanceof HostError ? e.message : '无法连接当前 Host，请检查服务与网络。')
    } finally {
      load(false)
      wait(false)
    }
  }
  if (connection)
    return (
      <QueryClientProvider client={connection.cache}>
        <connection.Workspace
          host={connection.host}
          profile={connection.profile}
          disconnect={() => disconnect(connection)}
          theme={theme}
          changeTheme={changeTheme}
          accent={accent}
          changeAccent={changeAccent}
        />
      </QueryClientProvider>
    )
  return (
    <main className="login">
      <div>
        <Brand />
        <h1>连接项目空间</h1>
        <p>用当前 Host 的访问密钥打开项目和对话。</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void login(e.currentTarget)
          }}
        >
          <label>
            访问密钥
            <input
              type="password"
              name="key"
              disabled={busy}
              required
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="输入个人访问密钥"
            />
          </label>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {missing && (
            <button type="button" autoFocus onClick={() => window.location.reload()}>
              重新加载页面
            </button>
          )}
          <button className="primary" disabled={busy}>
            {loading ? '加载工作台…' : busy ? '连接中…' : '连接'}
            <ArrowRight />
          </button>
        </form>
        <DeviceEntry disabled={busy} />
        <small className="row">
          <LockKeyhole size={13} />
          {location.host} · 密钥仅保留在内存
        </small>
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
