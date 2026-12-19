import { useState } from 'react'
import { Copy, GitCommitHorizontal } from 'lucide-react'
import type { Checkpoint } from '../../../packages/contracts/model.ts'
import './checkpoint.css'
import type { MergeTarget } from '../../../packages/contracts/merge.ts'
import { ReviewTicket } from './review-ticket.tsx'

export function CheckoutReview({
  requirement,
  record,
  listed,
  target,
}: {
  requirement: string
  record: Checkpoint
  listed: number
  target?: MergeTarget
}) {
  const { base, tree, files } = record
  const [info, notify] = useState('')
  const valid =
    /^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/.test(requirement) &&
    base.length === tree.length &&
    [base, tree].every((id) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id))
  const command =
    'npm run runner:export -- --requirement ' +
    requirement +
    ' --base ' +
    base +
    ' --tree ' +
    tree +
    ' --to .vibeone/review/' +
    requirement +
    '-' +
    tree.slice(0, 10)
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      notify('已复制')
    } catch {
      notify('请手动选择上方命令')
    }
  }
  return (
    <section className="checkpoint" aria-label="代码交接">
      <div>
        <GitCommitHorizontal size={16} />
        <strong>{requirement} · 需求累计改动</strong>
      </div>
      <dl>
        <dt>初始提交</dt>
        <dd>
          <code>{base}</code>
        </dd>
        <dt>目录树</dt>
        <dd>
          <code>{tree}</code>
        </dd>
      </dl>
      {!files ? (
        <p>当前可交接的文件没有改动。</p>
      ) : (
        <>
          <p>
            共 {files} 个文件{listed < files ? '，列出前 ' + listed + ' 个' : ''}
            。请人工复核后再合并。
          </p>
          {valid && (
            <details>
              <summary>在执行器导出补丁</summary>
              <p>在执行器的 VibeOne 根目录运行。检出需与此记录一致，导出不会提交或推送。</p>
              <code className="export">{command}</code>
              <div>
                <button className="outline small" onClick={copy}>
                  <Copy size={14} />
                  复制命令
                </button>
                <span role="status">{info}</span>
              </div>
            </details>
          )}
          {valid && target && (
            <ReviewTicket target={target} record={record} requirement={requirement} />
          )}
        </>
      )}
    </section>
  )
}
