import { useState } from 'react'
import { IdentityView } from '../../apps/web/src/identity-view.tsx'
const items = [
  { id: 'lin', name: '林知夏', source: 'config', roles: ['admin'], state: 'active' },
  { id: 'chen', name: '陈舟', source: 'config', roles: ['reviewer'], state: 'active' },
  { id: 'an', name: '安晴', source: 'enterprise', roles: ['operator'], state: 'active' },
  { id: 'tm-invite', name: '项目邀请人', source: 'local', roles: ['viewer'], state: 'active' },
]
export function IdentityStudy({ Modal }) {
  const [open, show] = useState(false),
    [mode, set] = useState('people')
  return (
    <main style={{ padding: 20, maxWidth: 900, margin: 'auto' }}>
      <h1>成员与权限</h1>
      <button className="outline" onClick={() => show(true)}>
        企业登录
      </button>
      <button className="link" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
        切换主题
      </button>
      <select
        className="source-select"
        aria-label="模拟状态"
        value={mode}
        onChange={(e) => set(e.target.value)}
      >
        <option value="people">普通</option>
        <option value="empty">无静态成员</option>
        <option value="stale">过期</option>
      </select>
      {open && (
        <Modal title="企业登录" wide close={() => show(false)}>
          <IdentityView
            close={() => show(false)}
            items={mode === 'empty' ? [] : items}
            stale={mode === 'stale'}
            project="SHOP"
            origin="http://localhost"
          />
        </Modal>
      )}
    </main>
  )
}
