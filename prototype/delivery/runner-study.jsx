import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { RunCapacity } from '../../apps/web/src/runner-policy.tsx'
import { policyBlock } from '../../packages/contracts/capacity.ts'
export function RunnerStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [show, toggle] = useState(false)
  const [mode, set] = useState('one')
  const [limit, cap] = useState(12)
  const [reserved, hold] = useState(3)
  const [message, notify] = useState('')
  const data = {
    day: '2026-12-19',
    started: 7,
    dailyStarts: limit,
    reserved,
    engines: ['codex'],
    readOnly: true,
  }
  const writes = mode === 'write'
  const count = mode === 'team' ? 3 : 1
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>AI 执行</h1>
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
      </header>
      <RunCapacity data={data} />
      <button className="primary" onClick={() => toggle(true)}>
        发起 AI 协作
      </button>
      <p role="status">{message}</p>
      <div className="tools-study">
        <button className="link" onClick={() => hold(0)}>
          取消排队
        </button>
        <button className="link" onClick={() => cap(7)}>
          模拟耗尽
        </button>
        <button className="link" onClick={() => cap(undefined)}>
          移除上限
        </button>
      </div>
      {show && (
        <Modal title="发起 AI 协作" close={() => toggle(false)}>
          <label>
            协作方式
            <select value={mode} onChange={(e) => set(e.target.value)}>
              <option value="one">单角色 · 交互设计</option>
              <option value="team">方案共创 · 3 步</option>
              <option value="write">单角色 · 开发</option>
            </select>
          </label>
          <label>
            执行引擎
            <select>
              <option>Codex · 可用</option>
              <option disabled>Claude Code · 项目未开放</option>
            </select>
          </label>
          <RunCapacity data={data} count={count} writes={writes} />
          <button
            className="primary"
            disabled={!!policyBlock(data, count, writes)}
            onClick={() => {
              hold(reserved + count)
              notify('已模拟预留 ' + count + ' 次')
              toggle(false)
            }}
          >
            模拟提交
          </button>
        </Modal>
      )}
    </main>
  )
}
