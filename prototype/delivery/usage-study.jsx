import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Usage } from '../../apps/web/src/usage-view.tsx'
import { usageDates } from '../../packages/contracts/usage.ts'
import { MonthlyAllowance } from '../../apps/web/src/monthly.tsx'
const captured = '2026-12-19T16:07:41.000Z'
export function UsageStudy() {
  const [dark, toggle] = useState(false),
    [mode, set] = useState('items'),
    [days, change] = useState(30)
  const rows = usageDates(captured, days)
    .map((day, i) => ({
      day,
      role: ['analyst', 'developer', 'reviewer', 'sre'][i % 4],
      engine: i % 3 ? 'codex' : 'claude',
      started: 1 + ((i * 5) % 11),
      reported: (i * 5) % 11,
      input: ((i * 5) % 11) * 12503,
      output: ((i * 5) % 11) * 1871,
    }))
    .filter((_, i) => i !== days - 2)
  const data = {
    project: 'SHOP',
    demo: true,
    captured,
    days,
    format: 1,
    rows:
      mode === 'empty'
        ? []
        : mode === 'zeros'
          ? [{ ...rows[0], reported: 1, input: 0, output: 0 }]
          : mode === 'missing'
            ? [rows[0]]
            : rows,
  }
  return (
    <main style={{ maxWidth: 966, margin: '28px auto', padding: '0 18px' }}>
      <header className="section-title">
        <h1>AI 用量</h1>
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
      <select
        className="source-select"
        aria-label="模拟状态"
        value={mode}
        onChange={(e) => set(e.target.value)}
      >
        {Object.entries({
          items: '统计报告',
          zeros: '零值',
          missing: '全部缺报',
          empty: '无启动',
          loading: '加载',
          error: '刷新失败',
          disabled: '无权访问',
          policy: '限额',
        }).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <div style={{ marginTop: 18 }}>
        {mode === 'disabled' ? (
          <p>仅管理员可以查看 AI 用量。</p>
        ) : mode === 'policy' ? (
          <section className="run-capacity">
            <MonthlyAllowance
              data={{ day: captured, monthlyStarts: 120, monthStarted: 113, reserved: 5 }}
            />
            <p>每日和每月限额分别按 UTC 自然日与自然月重置，任一余额不足时暂停新增启动。</p>
            <div className="capacity-warning">
              本次需要 3 次，本月仅剩 2 次。请等待预留释放或 UTC 下月再试。
            </div>
          </section>
        ) : (
          <Usage
            data={mode === 'loading' ? undefined : data}
            change={change}
            days={days}
            loading={mode === 'loading'}
            failed={mode === 'error'}
            reload={() => set('items')}
          />
        )}
      </div>
    </main>
  )
}
