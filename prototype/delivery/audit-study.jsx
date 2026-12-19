import { useState } from 'react'
import { Download, Moon, Sun } from 'lucide-react'
import { AuditPanel } from '../../apps/web/src/audit-panel.tsx'
export function AuditStudy() {
  const [open, change] = useState(true),
    [dark, toggle] = useState(false),
    [mode, set] = useState('normal')
  async function load(params) {
    await new Promise((done) => setTimeout(done, mode === 'loading' ? 4500 : 100))
    if (mode === 'error') throw Error('起止位置已失效，请重新核对项目记录。')
    const after = Number(params.get('after')?.split('.')[0] ?? 0)
    const start = params.has('tail') ? 402 : after
    const events = Array.from(
      { length: mode === 'empty' ? 0 : Math.min(500, 902 - start) },
      (_, i) => {
        const sequence = start + i + 1
        return {
          specversion: '1.0',
          source: '/vibeone/projects/VO',
          id: 'VO-' + sequence,
          subject: i % 2 ? 'VO-122' : 'VO-120',
          time: new Date(Date.UTC(2026, 11, 1, 1, sequence)).toISOString(),
          type: i % 2 ? 'io.vibeone.review.submit' : 'io.vibeone.requirement.confirm',
          datacontenttype: 'application/json',
          data: { actor: 'member2', sequence },
        }
      },
    )
    return {
      project: 'VO',
      events,
      end: 902,
      through: '902.example',
      cursor: events.at(-1)?.data.sequence + '.test',
      more: start + 500 < 902,
      prior: params.has('tail'),
    }
  }
  return (
    <main style={{ maxWidth: 830, margin: '24px auto', padding: '0 18px' }}>
      <header className="section-title" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
        <h1>审计日志</h1>
        <button className="outline small" onClick={() => change(!open)}>
          <Download size={14} />
          {open ? '收起导出' : '导出记录'}
        </button>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>
      {mode === 'connection' ? (
        <div>
          <h2>接入配置 · 审计采集</h2>
          <p>专用凭据仅可读取本项目的审计事件和关联编号。</p>
          <button className="link" onClick={() => set('normal')}>
            返回
          </button>
        </div>
      ) : (
        open && <AuditPanel key={mode} project="VO" load={load} collect={() => set('connection')} />
      )}
      <select
        className="source-select"
        aria-label="模拟状态"
        value={mode}
        onChange={(e) => set(e.target.value)}
      >
        <option value="normal">审计归档</option>
        <option value="empty">空项目</option>
        <option value="loading">加载</option>
        <option value="error">失效位置</option>
      </select>
    </main>
  )
}
