import { useState } from 'react'
import { Moon, Sun, ListChecks } from 'lucide-react'
import { Readiness } from '../../apps/web/src/readiness-view.tsx'
import { checkIds } from '../../packages/contracts/readiness.ts'
const observed = [
  ['verified', 1, 1],
  ['verified', 4, 4],
  ['blocked', 0, 1],
  ['unused', 0, 0],
  ['verified', 0, 6],
  ['pending', 1, 3],
  ['verified', 1, 1],
  ['unused', 0, 0],
  ['verified', 2, 2],
  ['verified', 6, 7],
  ['verified', 1, 1],
  ['pending', 0, 2],
  ['verified', 1, 2],
  ['verified', 0, 0],
  ['pending', 2, 3],
  ['verified', 3, 3],
  ['blocked', 1, 2],
  ['verified', 0, 1],
]
const sample = {
  format: 1,
  project: 'SHOP',
  demo: true,
  captured: new Date().toISOString(),
  checks: checkIds.map((id, i) => ({
    id,
    status: observed[i][0],
    count: observed[i][1],
    total: observed[i][2],
  })),
}
export function ReadinessStudy() {
  const [dark, toggle] = useState(false),
    [mode, set] = useState('items'),
    [destination, go] = useState('')
  return (
    <main style={{ maxWidth: 1030, margin: '32px auto', padding: '0 18px' }}>
      <header className="section-title" style={{ marginBottom: 20 }}>
        <h1>交付自检</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
        <button className="outline small" onClick={() => set('items')}>
          <ListChecks size={15} />
          交付自检
        </button>
        <select
          className="source-select"
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => set(e.target.value)}
        >
          {Object.entries({
            items: '项目报告',
            fresh: '首次接入',
            empty: '无阻塞',
            loading: '首次加载',
            stale: '刷新中',
            error: '刷新失败',
            disabled: '无权限',
          }).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <output>{destination}</output>
      </div>
      {mode === 'disabled' ? (
        <p>仅管理员可以查看交付自检。</p>
      ) : (
        <Readiness
          data={
            mode === 'fresh'
              ? {
                  ...sample,
                  checks: sample.checks.map((row) =>
                    [
                      'identity',
                      'sources',
                      'chat',
                      'drafts',
                      'runners',
                      'completed',
                      'prototype',
                      'builds',
                      'production',
                      'deployment',
                      'probes',
                      'schedules',
                      'extensions',
                    ].includes(row.id)
                      ? { id: row.id, status: 'unused', count: 0, total: 0 }
                      : row,
                  ),
                }
              : mode === 'loading'
                ? undefined
                : mode === 'empty'
                  ? { ...sample, checks: sample.checks.filter((row) => row.status !== 'blocked') }
                  : sample
          }
          loading={['loading', 'stale'].includes(mode)}
          failed={mode === 'error'}
          reload={() => {
            set('stale')
            setTimeout(() => set('items'), 380)
          }}
          visit={(page, focus) => go([page, focus].filter(Boolean).join('/'))}
        />
      )}
    </main>
  )
}
