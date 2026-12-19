import { useState } from 'react'
import { Box, CircleCheckBig, CircleDashed, CircleX, Moon, Sun } from 'lucide-react'
import './build.css'
const artifact = 'pkg:oci/order@sha256%3A' + '4ba3c801'.repeat(8)
export function BuildStudy() {
  const [state, set] = useState('empty')
  const [dark, theme] = useState(false)
  const good = ['passed', 'frozen'].includes(state)
  return (
    <div className="group-study">
      <div className="section-title">
        <h1>开发任务</h1>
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
      <p>VO-128 · 订单中心支持批量导出</p>
      {state !== 'frozen' && (
        <div className="filters">
          {[
            ['empty', '等待'],
            ['failed', '检查失败'],
            ['passed', '检查通过'],
          ].map(([k, n]) => (
            <button key={k} className={state === k ? 'selected' : ''} onClick={() => set(k)}>
              {n}
            </button>
          ))}
        </div>
      )}
      <section className="build-panel">
        <div className="build-legend">
          <Box size={16} />
          <strong>构建证据</strong>
          <span>{state === 'frozen' ? '已冻结' : 'VO-128 · 版本 16'}</span>
        </div>
        {state === 'empty' ? (
          <p>任务完成后，请 CI 上报此版本的最终构建。</p>
        ) : (
          <>
            <p>
              构建 #91 · <code>1949e0cd6a9f</code>
            </p>
            <code>{artifact}</code>
          </>
        )}
        <div className="build-flags">
          {['unit', 'security', 'integration'].map((name, i) => {
            const ok = good || (state === 'failed' && i === 0),
              bad = state === 'failed' && i === 1
            const Tag = ok ? CircleCheckBig : bad ? CircleX : CircleDashed
            return (
              <span key={name} className={ok ? 'passed' : bad ? 'failed' : ''}>
                <Tag size={14} />
                {name} · {ok ? '通过' : bad ? '失败' : '缺失'}
              </span>
            )
          })}
        </div>
      </section>
      {state === 'frozen' ? (
        <>
          <p>已固定发布制品，退回后需要新的构建。</p>
          <button className="outline" onClick={() => set('empty')}>
            退回开发
          </button>
        </>
      ) : (
        <button className="primary" disabled={!good} onClick={() => set('frozen')}>
          提交代码评审
        </button>
      )}
    </div>
  )
}
