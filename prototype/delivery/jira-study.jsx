import { useState } from 'react'
import { CircleDot, Inbox, ClipboardList, Sun, Moon } from 'lucide-react'
import { draft } from '../../packages/contracts/connections.ts'
import { templateFor } from '../../packages/contracts/catalog.ts'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import { JiraCheck } from './jira-check.tsx'
import '../../apps/web/src/form-frame.css'

const source = templateFor('jira')
const template = {
  ...source,
  icon: ClipboardList,
  fields: source.fields.map((f) =>
    f.id === 'site'
      ? { ...f, hint: '仅填写 https://站点名.atlassian.net，不含路径和结尾斜杠。' }
      : f,
  ),
  about: '仅接收带指定标签、明确无安全级别的新工单。',
  credential:
    source.credential +
    '创建事件必须含 issue.fields.security 且值为 null。缺失时拒收。启用前在源码目录运行 npm run jira:check 核对样本。',
}
function simulatedPrepare(t, v) {
  if (v.site === 'http://127.0.0.1:9090')
    throw Error('请填写完整 Jira Cloud 站点地址，格式为 https://站点名.atlassian.net。')
  if (v.projectId === '0') throw Error('请填写正整数形式的项目数字 ID。')
  if (v.projectKey === 'shop')
    throw Error('项目键须为 2 至 32 位，以大写字母开头，仅含大写字母、数字和下划线。')
  if (v.label === 'bad label')
    throw Error('入站标签须为 1 至 100 位，仅含英文字母、数字、点、短横线和下划线。')
  return draft(t, v)
}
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
          prepare={simulatedPrepare}
          restore={() => []}
          save={() => {}}
          review={async () => ({ issues: [], credentials: [] })}
        />
      )}
    </main>
  )
}
