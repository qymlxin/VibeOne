import { useState } from 'react'
import { Download } from 'lucide-react'
import type { MergeTarget } from '../../../packages/contracts/merge.ts'
import type { Checkpoint } from '../../../packages/contracts/model.ts'
import type { ReviewTicketData } from '../../../packages/contracts/review.ts'
import { downloadJson } from './download.ts'

export function ReviewTicket({
  target,
  requirement,
  record,
}: {
  target: MergeTarget
  requirement: string
  record: Checkpoint
}) {
  const [state, update] = useState<'idle' | 'ready' | 'error'>('idle')
  const { provider, projectId, projectUrl, branch } = target
  const { base, tree, files } = record
  const source = 'review/' + requirement + '-' + tree.slice(0, 12)
  const file = requirement + '-' + tree.slice(0, 10) + '.review.json'
  function download() {
    try {
      const ticket: ReviewTicketData = {
        format: 1,
        requirement,
        target: { provider, projectId, projectUrl, branch },
        checkpoint: { base, tree, files },
      }
      const bytes = new TextEncoder().encode(JSON.stringify(ticket, null, 2) + '\n')
      downloadJson(bytes, file)
      update('ready')
    } catch {
      update('error')
    }
  }
  return (
    <details className="review-ticket">
      <summary>在独立评审机创建草稿</summary>
      <dl>
        <dt>代码平台</dt>
        <dd>
          {provider === 'github' ? 'GitHub' : 'GitLab'} · #{projectId}
        </dd>
        <dt>项目地址</dt>
        <dd>
          <code>{projectUrl}</code>
        </dd>
        <dt>目标分支</dt>
        <dd>
          <code>{branch}</code>
        </dd>
        <dt>建议分支</dt>
        <dd>
          <code>{source}</code>
        </dd>
      </dl>
      <p>
        评审单只含仓库、需求编号和版本信息。将它和补丁分别交给评审人。下载不会创建草稿或推送代码。
      </p>
      <div>
        <button className="outline small" onClick={download}>
          <Download size={14} />
          {state === 'error' ? '重试下载' : '下载评审单'}
        </button>
        {state === 'ready' && <span role="status">已请求下载。请在评审机核对后再确认外发。</span>}
        {state === 'error' && <span role="alert">无法下载评审单，请检查浏览器权限。</span>}
      </div>
      <p>
        先在可信克隆中复核、提交并发布来源分支，再运行 <code>npm run review -- plan</code>{' '}
        核对远端。评审令牌仅存放在评审机。
      </p>
    </details>
  )
}
