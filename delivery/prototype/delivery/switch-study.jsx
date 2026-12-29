import { useCallback, useRef, useState } from 'react'
import { ProjectSwitcher } from '../../apps/web/src/project-switcher.tsx'
const projects = [
  { id: 'LAB', name: '试验项目' },
  { id: 'VO', name: '星云商城' },
  { id: 'FIN', name: '财务对账' },
  { id: 'MOBILE', name: '移动端' },
  { id: 'CLOUD', name: '基础平台' },
  { id: 'PAY', name: '支付中心' },
  { id: 'SERVICE2026X', name: '跨区域客服体验与客户响应 · ' + 'CustomerResponse'.repeat(4) },
  { id: 'SOCIAL', name: '会员运营' },
]
export function SwitchStudy({ Modal }) {
  const [entry, show] = useState('')
  const [open, setOpen] = useState(false)
  const mode = useRef(null)
  const attempt = useRef(0)
  const load = useCallback(async (ids) => {
    const kind = mode.current.value
    const request = ++attempt.current
    await new Promise((res) => setTimeout(res, kind === 'slow' && request === 1 ? 840 : 80))
    if (kind === 'error' && request === 1) throw Error()
    return ids.map((id) => {
      const index = projects.findIndex((p) => p.id === id)
      const reviews = index === 1 ? 5 : index === 3 ? 2 : 0
      const incidents = index === 1 ? 3 : index === 2 ? 1 : 0
      const deadlines = index === 1 ? 1 : 0
      const extra = index === 1 ? 3 : index === 5 ? 2 : index === 6 ? 12345678 : 0
      return { id, unread: reviews + incidents + deadlines + extra, reviews, incidents, deadlines }
    })
  }, [])
  return (
    <main className="destination scroll">
      <h1>项目与通知</h1>
      <div className="row" style={{ flexWrap: 'wrap', padding: 12 }}>
        <select ref={mode} aria-label="模拟状态">
          <option value="normal">已就绪</option>
          <option value="error">首次失败</option>
          <option value="slow">慢速返回</option>
        </select>
        <button
          className="outline"
          onClick={() => {
            const root = document.documentElement
            root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
          }}
        >
          切换主题
        </button>
        <button
          className="primary"
          onClick={() => {
            attempt.current = 0
            setOpen(true)
          }}
        >
          切换项目
        </button>
        <p className="ps-choice">{entry}</p>
      </div>
      {open && (
        <Modal title="切换项目" close={() => setOpen(false)}>
          <ProjectSwitcher
            projects={projects}
            selected="VO"
            load={load}
            go={(id, view) => {
              show(id + ' · ' + (view === 'work' ? '需求池' : '我的通知'))
              setOpen(false)
            }}
          />
        </Modal>
      )}
    </main>
  )
}
