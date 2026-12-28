import { useState } from 'react'
import { RouteState } from '../../apps/web/src/route-state.tsx'
export function LoadingStudy() {
  const [failed, change] = useState(false)
  return (
    <main className="destination scroll">
      <div className="crumb">商店项目 · 需求池</div>
      <div className="content">
        <RouteState failed={failed} reload={() => change(false)} />
        <button className="link" onClick={() => change(true)}>
          模拟离线
        </button>
        <button className="link" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
          切换主题
        </button>
      </div>
    </main>
  )
}
