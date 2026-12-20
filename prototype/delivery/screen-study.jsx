import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { FlowEditor, FlowPreview } from '../../apps/web/src/wireflow.tsx'

import { orderScreens as demo } from '../../apps/server/demo-screens.ts'
export function ScreenStudy() {
  const [screens, update] = useState(demo),
    [mode, set] = useState('review'),
    [dark, theme] = useState(false),
    [report, measure] = useState()
  return (
    <main style={{ maxWidth: 870, margin: '3vh auto', padding: '16px' }}>
      <div className="section-title">
        <h1>原型走查 · v1</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      {mode === 'edit' ? (
        <>
          <FlowEditor screens={screens} onChange={update} name="订单导出" />
          <button disabled={!screens.length} className="primary" onClick={() => set('review')}>
            预览方案
          </button>
        </>
      ) : (
        <>
          <FlowPreview screens={screens} report={measure} />
          <div className="wire-line" style={{ marginTop: 20 }}>
            <button
              className="outline"
              onClick={() => {
                measure(undefined)
                set('edit')
              }}
            >
              编辑页面
            </button>
            <span className="wire-grow" />
            <button
              className="primary"
              onClick={() => set('checked')}
              disabled={!report?.retried || !report.navigated || !!report.issues.length}
            >
              记录通过
            </button>
          </div>
          {mode === 'checked' && <p>验证记录已绑定本版方案。</p>}
        </>
      )}
    </main>
  )
}
