import { useState } from 'react'
import { Sun, Moon } from 'lucide-react'
import { downloadJson } from '../../apps/web/src/download.ts'
import { ExportDetails, verifiedBytes } from '../../apps/web/src/evidence-view.tsx'
const mock = {
  id: 'VO-120',
  version: 29,
  operator: 'operator',
  closed: '12 月 19 日 14:20',
  sequence: 177,
  counts: {
    sources: 2,
    tasks: 5,
    designs: 2,
    runs: 4,
    decisions: 6,
    checks: 3,
    attempts: 1,
    observations: 4,
    recoveries: 1,
  },
}
export function EvidenceStudy({ Modal }) {
  const [status, set] = useState('closed'),
    [dark, toggle] = useState(false),
    [view, open] = useState(null)
  const preview = () => {
    open('loading')
    verifiedBytes(mock, status === 'error' ? 'different' : undefined).then(open, () =>
      open('failed'),
    )
  }
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>发布与运维</h1>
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
      </div>
      <div className="filters">
        {[
          ['closed', '交付成功'],
          ['error', '校验异常'],
          ['legacy', '历史记录'],
        ].map(([k, label]) => (
          <button key={k} className={status === k ? 'selected' : ''} onClick={() => set(k)}>
            {label}
          </button>
        ))}
      </div>
      <p>采购单补充变更历史 · 已交付</p>
      <div className="file-bar">
        {status === 'legacy' ? (
          <small>该次交付未保存档案，仍可查阅原有记录。</small>
        ) : (
          <>
            <div>
              <strong>交付档案</strong>
              <small>交付时已冻结 · 版本 29</small>
            </div>
            <button className="outline" type="button" onClick={preview}>
              查看档案
            </button>
          </>
        )}
      </div>
      {view && (
        <Modal title="交付档案" close={() => open(null)}>
          {view === 'failed' ? (
            <p role="alert">档案校验失败，请核对备份并联系管理员。</p>
          ) : view === 'loading' ? (
            <p role="status">正在读取档案…</p>
          ) : (
            <ExportDetails
              summary={{ ...mock, sha256: view.hash }}
              download={() => downloadJson(view.data, 'VO-120-v29.json')}
            />
          )}
        </Modal>
      )}
    </main>
  )
}
