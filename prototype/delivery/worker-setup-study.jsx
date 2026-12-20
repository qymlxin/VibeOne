import { useState } from 'react'
import { Sun, Moon } from 'lucide-react'
import { WorkerSetup } from '../../apps/web/src/worker-setup.tsx'
export function WorkerSetupStudy() {
  const [dark, toggle] = useState(false)
  const [mode, set] = useState('active')
  const [to, go] = useState('')
  const data = {
    project: 'SHOP',
    demo: mode === 'demo',
    origin: mode === 'local' ? 'http://127.0.0.1:4000' : 'https://delivery.example',
    configured: mode !== 'empty' && mode !== 'demo',
    readOnly: mode === 'locked',
    captured: '2026-12-19T17:00:11.000Z',
    engines: [
      {
        engine: 'codex',
        allowed: true,
        online: mode !== 'empty' && mode !== 'demo',
        success:
          mode === 'empty' || mode === 'demo'
            ? undefined
            : { requirement: 'SHOP-178', role: 'analyst', at: '2026-12-18T16:37:31.000Z' },
      },
      { engine: 'claude', allowed: mode !== 'locked', online: false },
    ],
  }
  return (
    <main style={{ maxWidth: 956, margin: '22px auto', padding: '0 18px' }}>
      <header className="section-title">
        <h1>执行器接入</h1>
        <button
          aria-label="切换主题"
          className="icon"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      <select
        className="source-select"
        aria-label="模拟状态"
        value={mode}
        onChange={(e) => {
          go('')
          set(e.target.value)
        }}
      >
        {Object.entries({
          active: '运行中',
          local: '本机服务',
          empty: '未配置',
          locked: '单引擎',
          demo: '演示',
          loading: '加载',
          error: '错误',
          stale: '刷新失败',
          forbidden: '无权访问',
        }).map(([k, v]) => (
          <option value={k} key={k}>
            {v}
          </option>
        ))}
      </select>{' '}
      <output>{to}</output>
      {mode === 'forbidden' ? (
        <p>仅管理员可以接入项目执行器。</p>
      ) : (
        <WorkerSetup
          key={['demo', 'locked', 'empty'].includes(mode) ? mode : 'private'}
          data={['loading', 'error'].includes(mode) ? undefined : data}
          loading={mode === 'loading'}
          failed={['stale', 'error'].includes(mode)}
          reload={() => set('active')}
          configure={() => go('前往接入配置')}
          visit={go}
        />
      )}
    </main>
  )
}
