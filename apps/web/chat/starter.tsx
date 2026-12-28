import { useState, type ReactNode } from 'react'
import {
  ClipboardList,
  CodeXml,
  ArrowUpRight,
  Blocks,
  FileCheck2,
  GitPullRequest,
  ListChecks,
  TimerReset,
  Activity,
} from 'lucide-react'
import { Avatar } from './avatar.tsx'
import { engineName, type Agent, type Effort, type Engine } from './host.ts'
import { effortLabels } from './dispatch.tsx'
import './starter.css'

const groups = ['全部', '产品', '研发', '运维']
const ideas = [
  [
    [
      ClipboardList,
      '梳理需求',
      '整理目标、用户故事和验收条件。',
      '请先整理这项业务需求。区分已确认事实与待核实假设，给出用户故事、范围、验收条件和需要我回答的问题。',
    ],
    [
      Blocks,
      '拆解里程碑',
      '把目标分成可交付的小任务。',
      '请将下面的目标拆成可以独立验收的任务，说明每项任务的依赖、验收标准、适合的角色以及第一步。',
    ],
    [
      FileCheck2,
      '整理工单',
      '从反馈里提取可复现的问题。',
      '请把以下反馈整理为工单草稿。列出影响范围、复现步骤、预期与实际结果、证据和需要补充的信息，不要直接提交。',
    ],
  ],
  [
    [
      CodeXml,
      '审查变更',
      '逐项核对改动与缺失的测试。',
      '请先只读评审以下变更。按影响列出可能的缺陷、定位依据、复现步骤、修复建议与遗漏的回归测试。',
    ],
    [
      GitPullRequest,
      '设计实现',
      '核对现有接口、兼容性和风险。',
      '请阅读现有实现，先给出设计方案、改动范围、兼容性、验证方式和回退策略。等我确认后再写代码。',
    ],
    [
      ListChecks,
      '编写测试计划',
      '按优先级划分验证场景。',
      '请为下面的功能设计测试矩阵。覆盖主流程、权限、边界、错误恢复与并发情况，给出准备条件和明确预期。',
    ],
  ],
  [
    [
      ArrowUpRight,
      '准备上线',
      '列出发布步骤、观察指标和回退方案。',
      '请根据下面的部署环境整理上线检查单，列出依赖、发布顺序、验收条件、观察指标、停止条件和回退方案。只做规划。',
    ],
    [
      Activity,
      '分析告警',
      '明确影响时间和排查顺序。',
      '请根据以下已脱敏的告警和日志，按时间梳理影响和证据，给出需要人工验证的假设与只读排查方案。',
    ],
    [
      TimerReset,
      '复盘故障',
      '按证据整理时间线和改进行动。',
      '请整理以下事件的时间线、用户影响、已确认原因、证据不足之处、后续行动和验收方式。',
    ],
  ],
] as const

export function Starter({
  title,
  members,
  engines,
  effort,
  insert,
  disabled = false,
  children,
}: {
  title: string
  members: Agent[]
  engines: Engine[]
  effort?: Effort
  insert: (draft: string) => void
  disabled?: boolean
  children?: ReactNode
}) {
  const [filter, show] = useState(0)
  const rows =
    filter === 0
      ? ideas.map((group, i) => ({ idea: group[0], group: i }))
      : ideas[filter - 1]!.map((idea) => ({ idea, group: filter - 1 }))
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
        <p>
          {children
            ? '选择项目成员，或先从一份草稿开始。'
            : '选一个起点，补充项目背景，再决定交给谁。'}
        </p>
        {children ?? (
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
        )}
        <div role="group" className="starter-groups" aria-label="起步模板">
          {groups.map((name, i) => (
            <button key={name} aria-pressed={i === filter} onClick={() => show(i)}>
              {name}
            </button>
          ))}
        </div>
        <div className="starter-cards">
          {rows.map(({ idea: [Icon, name, caption, prompt], group }) => (
            <button
              key={name}
              disabled={disabled}
              aria-label={'使用模板 ' + name}
              title="放入草稿，发送前可修改"
              onClick={() => insert(prompt + '\n\n')}
            >
              <span className={'starter-icon tone-' + group}>
                <Icon />
              </span>
              <span>
                <strong>{name}</strong>
                <small>{caption}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
