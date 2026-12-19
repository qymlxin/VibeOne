import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Brand } from '../../apps/web/src/brand.tsx'
import { InstallPlanner } from '../../apps/web/src/install-view.tsx'
import './install-shell.css'

export function Installer() {
  const [dark, change] = useState(document.documentElement.dataset.theme === 'dark')
  return (
    <div className="install-shell">
      <header>
        <Brand />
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
        <h1>安装 VibeOne</h1>
        <p className="install-desc">准备企业私有部署参数。团队与身份设置请使用新实例向导。</p>
        <InstallPlanner />
      </main>
    </div>
  )
}
