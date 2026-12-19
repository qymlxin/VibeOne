import { useState } from 'react'
import { Moon, Sun, FolderPlus } from 'lucide-react'
import { SetupWizard } from '../../apps/web/src/setup-view.tsx'
import { projectFile, extendProject } from '../../packages/contracts/project-setup.ts'
import { fileName } from '../../packages/contracts/setup.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
export function SetupStudy({ Modal }) {
  const [visible, open] = useState(false),
    [dark, toggle] = useState(false),
    [broken, fail] = useState(false)
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>集成与插件</h1>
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
      <p>连接由企业管理员在实例配置中维护。</p>
      <button className="outline" type="button" onClick={() => open(true)}>
        <FolderPlus size={15} />
        新实例向导
      </button>
      <button className="outline" onClick={() => fail(!broken)}>
        {broken ? '恢复下载' : '模拟下载失败'}
      </button>
      {visible && (
        <Modal title="新实例向导" close={() => open(false)}>
          <SetupWizard
            save={(plan, reuse) => {
              if (broken) throw new Error()
              downloadJson(
                new TextEncoder().encode(
                  JSON.stringify(reuse ? extendProject(plan, reuse) : plan, null, 2) + '\n',
                ),
                reuse ? projectFile(plan) : fileName(plan),
              )
            }}
          />
        </Modal>
      )}
    </main>
  )
}
