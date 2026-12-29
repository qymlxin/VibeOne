import { useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Bug, ClipboardList, CodeXml, GitPullRequest, SquarePen } from 'lucide-react'
import { Avatar } from './avatar.tsx'
import { bytes, engineName, type Agent, type Effort, type Engine } from './host.ts'
import { effortLabels } from './dispatch.tsx'
import type { Drafts } from './composer.tsx'
import './starter.css'

const prompts = [
  [CodeXml, '读懂代码', '请梳理这段代码的入口、关键依赖和数据流，标出建议先看的文件和函数。'],
  [
    Bug,
    '排查错误',
    '请根据下面的报错和复现步骤定位原因，区分已知事实和推测，给出最小修复建议和验证步骤。',
  ],
  [
    GitPullRequest,
    '审查变更',
    '请先只读评审以下变更。按影响列出可能的缺陷、定位依据、修复建议与遗漏的回归测试。',
  ],
  [
    ClipboardList,
    '梳理需求',
    '请整理目标、用户故事、范围和验收条件，区分已确认事实与需要核实的问题。',
  ],
] as const

function Prompts({ disabled, insert }: { disabled: boolean; insert: (text: string) => void }) {
  return (
    <div role="group" className="starter-prompts" aria-label="起步模板">
      {prompts.map(([Icon, name, text]) => (
        <button
          key={name}
          disabled={disabled}
          aria-label={'使用模板 ' + name}
          title="追加到草稿，发送前可修改"
          onClick={() => insert(text + '\n\n')}
        >
          <Icon aria-hidden="true" />
          {name}
        </button>
      ))}
    </div>
  )
}

export function introIssue(text: string, size = bytes(text)) {
  if (text.includes('\0')) return '草稿含无效字符，请修改后再创建对话。'
  if (size > 32000) return '草稿超过 32,000 字节，请缩短后再创建对话。'
  return ''
}

export function Kickoff({
  project,
  drafts,
  start,
  busy,
  offline,
  agentAction,
  tools,
}: {
  project: string
  drafts: Drafts
  start: () => void
  busy: boolean
  offline: boolean
  agentAction: ReactNode
  tools?: () => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [draft, edit] = useState(drafts.intro)
  const [warning, warn] = useState('')
  const size = bytes(draft)
  const error = introIssue(draft, size)
  const blocked = busy || offline || !!error
  function change(next: string) {
    drafts.intro = next
    edit(next)
    warn('')
  }
  function insert(text: string) {
    const next = draft + (draft && !draft.endsWith('\n') ? '\n' : '') + text
    if (introIssue(next)) warn('加上模板会超过 32,000 字节，已保留原文。')
    else change(next)
    input.current?.focus()
  }
  return (
    <div className="starter-scroll scroll">
      <section className="starter">
        <div className="starter-title">
          <h1>在 {project} 开始对话</h1>
        </div>
        <div className="intro-box">
          <textarea
            ref={input}
            aria-label="起步草稿"
            aria-keyshortcuts="Control+Enter Meta+Enter"
            aria-invalid={!!error}
            aria-describedby={error || warning ? 'intro-error' : undefined}
            placeholder="描述一个功能、粘贴报错，或先写下你的想法…"
            value={draft}
            rows={3}
            disabled={busy}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                (e.metaKey || e.ctrlKey) &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault()
                if (!blocked && !e.repeat) start()
              }
            }}
          />
          <div className="intro-actions">
            {agentAction}
            {size >= 28000 && <small>{size} / 32000</small>}
            <button
              className="primary"
              title="新建对话 · ⌘/Ctrl Enter"
              disabled={blocked}
              onClick={start}
            >
              <SquarePen aria-hidden="true" />
              新建对话
            </button>
          </div>
        </div>
        {(error || warning) && (
          <p className="danger" role="alert" id="intro-error">
            {error || warning}
          </p>
        )}
        <Prompts disabled={busy || !!error} insert={insert} />
        {tools && (
          <div className="starter-tools">
            <button onClick={tools}>
              打开本机工具 <ArrowUpRight aria-hidden="true" />
            </button>
            <small>文件、编辑、Git 和终端 · 目录单独授权</small>
          </div>
        )}
      </section>
    </div>
  )
}

export function Starter({
  title,
  members,
  engines,
  effort,
  insert,
  disabled,
}: {
  title: string
  members: Agent[]
  engines: Engine[]
  effort?: Effort
  insert: (draft: string) => void
  disabled: boolean
}) {
  const available = members.length > 0 && members.every((a) => engines.includes(a.engine))
  return (
    <div className="starter-scroll scroll">
      <section className="starter">
        <div className="starter-title">
          {!!members.length && (
            <span className="starter-members">
              {members.slice(0, 3).map((a) => (
                <Avatar key={a.id} agent={a} animated />
              ))}
            </span>
          )}
          <h1>{title}</h1>
        </div>
        <div className="starter-engine">
          <i className={available ? 'ready' : ''} />
          <span className="cut">
            {members.length > 1
              ? members.length + ' 位成员'
              : members[0]
                ? engineName[members[0].engine]
                : '请选择成员'}
          </span>
          <span>· {effort ? effortLabels[effort] + '强度' : '默认强度'}</span>
          {!available && !!members.length && <span>· 离线</span>}
        </div>
        <Prompts disabled={disabled} insert={insert} />
      </section>
    </div>
  )
}
