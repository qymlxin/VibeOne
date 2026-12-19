import { ExternalLink, GitMerge } from 'lucide-react'
import './merge-check.css'
const states = {
  pending: [
    '等待合并记录',
    '请在同一仓库完成评审和合并。标题以需求编号加方括号开头，CI 需上报合并编号和最终提交。',
  ],
  checking: ['正在核对合并记录', '请稍后刷新。如果服务中断，请让 CI 使用新事件编号上报。'],
  missing: ['缺少合并编号', '请让 CI 在 customData.change 填入合并编号，使用新事件编号上报。'],
  skipped: ['尚未核对合并记录', '请先通过所有必需检查，再由 CI 重新上报。'],
  unavailable: ['暂时无法核对', '请检查只读令牌、仓库权限和服务连通性，再使用新事件编号上报。'],
  mismatch: ['合并记录不符', '请核对需求编号、仓库和目标分支，并从已合并的最终提交重新构建。'],
  matched: ['合并记录一致', '已核对目标分支和构建提交。请在仓库查看评审意见。'],
} as const
type Target = {
  provider: 'github' | 'gitlab'
  projectUrl: string
  projectId: number
  branch: string
}
type Evidence = Target & {
  state: Exclude<keyof typeof states, 'pending'>
  number?: number
  commit?: string
  url?: string
}
export function MergeCheck({
  policy,
  evidence,
  requirement,
}: {
  policy?: Target
  evidence?: Evidence
  requirement: string
}) {
  const target = evidence ?? policy
  if (!target) return null
  const state = evidence?.state ?? 'pending'
  const [title, hint] = states[state]
  const github = target.provider === 'github'
  const label =
    (github ? 'GitHub' : 'GitLab') +
    (evidence?.number ? (github ? ' #' : ' !') + evidence.number : '')
  const verified = state === 'matched' && evidence?.url && evidence.commit
  return (
    <details className={'merge-check ' + state} key={state + label}>
      <summary>
        {title} · {label}
      </summary>
      <div>
        <GitMerge size={14} aria-hidden />{' '}
        <span>
          {target.projectUrl} → <code>{target.branch}</code>
        </span>
      </div>
      <p>{hint}</p>
      {verified ? (
        <a href={evidence.url} target="_blank" rel="noopener noreferrer">
          查看{github ? '拉取请求' : '合并请求'} ·{' '}
          <code title={evidence.commit}>{evidence.commit!.slice(0, 12)}</code>{' '}
          <ExternalLink size={13} aria-hidden />
        </a>
      ) : (
        state !== 'checking' && (
          <small>
            标题前缀 <code>[{requirement}]</code>
          </small>
        )
      )}
    </details>
  )
}
