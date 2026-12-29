import { useState, type ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Brand } from '../../apps/web/src/brand.tsx'
import { InstallPlanner } from '../../apps/web/src/install-view.tsx'
import './install-shell.css'

export function Installer({
  content,
  acceptance,
  initial = false,
}: { content?: ReactNode; acceptance?: ReactNode; initial?: boolean } = {}) {
  const [review, show] = useState(initial && !!acceptance)
  const [dark, change] = useState(document.documentElement.dataset.theme === 'dark')
  return (
    <div className="install-shell">
      <header>
        <Brand />
        {acceptance && (
          <div role="group" aria-label="交付工具" className="install-tools">
            <button type="button" aria-pressed={!review} onClick={() => show(false)}>
              安装配置
            </button>
            <button type="button" aria-pressed={review} onClick={() => show(true)}>
              现场验收
            </button>
          </div>
        )}
        <button
          type="button"
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            change(!dark)
          }}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>
      <main>
        <div hidden={review} className="install-draft">
          <h1>安装 VibeOne</h1>
          <p className="install-desc">准备容器或 Linux 主机部署参数。团队与身份设置请使用新实例向导。</p>
          {content ?? <InstallPlanner />}
        </div>
        {acceptance && <div hidden={!review}>{acceptance}</div>}
      </main>
    </div>
  )
}
