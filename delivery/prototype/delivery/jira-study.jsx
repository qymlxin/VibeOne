import { useState } from 'react'
import { CircleDot, Inbox, ClipboardList, Sun, Moon } from 'lucide-react'
import { draft } from '../../packages/contracts/connections.ts'
import { templateFor } from '../../packages/contracts/catalog.ts'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import { JiraCheck } from '../../apps/web/src/jira-check.tsx'
import '../../apps/web/src/form-frame.css'

const template = { ...templateFor('jira'), icon: ClipboardList }
export function JiraStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [admin, allow] = useState(true)
  const [configured, active] = useState(true)
  const project = 'SHOPDEMO2026'
  return (
    <main style={{ width: 'min(960px,94vw)', margin: '24px auto' }}>
      <div className="ti-tools">
        <button
          className="outline"
          onClick={() => {
            theme(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}切换主题
        </button>
        <button className="outline" onClick={() => allow(!admin)}>
          {admin ? '切换为查看者' : '切换为管理员'}
        </button>
        <button className="outline" onClick={() => active(!configured)}>
          {configured ? '模拟停用' : '恢复配置'}
        </button>
      </div>
      <section className="integration">
        <h2>需求入口与整理</h2>
        <div className="wide-row">
          <Inbox size={18} aria-hidden />
          <div className="grow">
            <strong>Jira Cloud</strong>
            <div className="muted">{configured ? '项目 SHOP · 工单创建' : '签名 Webhook'}</div>
          </div>
          <span className={'badge ' + (configured ? 'blue' : '')}>
            <CircleDot size={13} />
            {configured ? '已配置' : '未启用'}
          </span>
          {admin && configured && <JiraCheck project={project} />}
        </div>
      </section>
      {admin && (
        <ConnectionView
          Modal={Modal}
          templates={[template]}
          installed={[]}
          project={project}
          commands="在主机执行检查。"
          prepare={draft}
          restore={() => []}
          save={() => {}}
          review={async () => ({ issues: [], credentials: [] })}
        />
      )}
    </main>
  )
}
