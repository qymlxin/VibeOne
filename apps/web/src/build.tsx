import { Box, CircleCheckBig, CircleDashed, CircleX, ExternalLink } from 'lucide-react'
import { MergeCheck } from './merge-check.tsx'
import { TreeCheck } from './tree-check.tsx'
import {
  buildPasses,
  treeVerdict,
  type Build,
  type Requirement,
} from '../../../packages/contracts/model.ts'
import { useApp } from './api.ts'
import './build.css'

export function BuildPanel({ item, build }: { item: Requirement; build?: Build }) {
  const { ws } = useApp()
  if (
    !build &&
    (item.status === 'withdrawn' || !ws.quality || !['development', 'release'].includes(item.stage))
  )
    return null
  const frozen = !!item.build
  const required = ws.quality?.required ?? build?.required ?? []
  const checks = new Set([...required, ...(build?.checks.map((c) => c.name) ?? [])])
  const failingChecks =
    build &&
    (build.checks.some((c) => c.status === 'failed') ||
      required.some((name) => !build.checks.some((c) => c.name === name && c.status === 'passed')))
  const stale =
    !buildPasses(ws.quality, build) && (build?.status === 'passed' || item.stage === 'release')
  return (
    <section className="build-panel" aria-label="构建证据">
      <div className="build-legend">
        <Box size={16} />
        <strong>构建证据</strong>
        <span>
          {frozen ? '已冻结 · ' : ''}
          {item.id} · 版本 {build?.revision ?? item.version}
        </span>
      </div>
      {build ? (
        <>
          <p>
            {build.url ? (
              <a target="_blank" rel="noopener noreferrer" href={build.url}>
                {build.name} <ExternalLink size={13} />
              </a>
            ) : (
              build.name
            )}{' '}
            · <code title={build.commit}>{build.commit.slice(0, 12)}</code>
          </p>
          <code>{build.artifact}</code>
        </>
      ) : (
        !stale && (
          <p>
            {item.tasks.some((t) => t.status !== 'done')
              ? '完成全部任务后，再由 CI 上报最终构建。'
              : '等待 CI 上报此版本的最终构建。'}
          </p>
        )
      )}
      <div className="build-flags">
        {[...checks].map((name) => {
          const status = build?.checks.find((c) => c.name === name)?.status
          const Tag =
            status === 'passed' ? CircleCheckBig : status === 'failed' ? CircleX : CircleDashed
          return (
            <span key={name} className={status}>
              <Tag size={14} />
              {name} ·{' '}
              {status === 'passed'
                ? '通过'
                : status === 'failed'
                  ? '失败'
                  : status === 'skipped'
                    ? '跳过'
                    : '缺失'}
            </span>
          )
        })}
      </div>
      {(ws.quality?.requireRunnerTree || build?.treeCheck) && (
        <TreeCheck
          status={treeVerdict(build)}
          tree={build?.tree}
          run={build?.treeCheck?.run}
          expected={build?.treeCheck?.expected}
        />
      )}
      <MergeCheck requirement={item.id} policy={ws.quality?.merge} evidence={build?.merge} />
      {item.status === 'withdrawn' ? null : stale ? (
        <p className="warn">
          构建证据与当前策略不符。
          {frozen || item.stage === 'release' ? '请退回开发。' : '请 CI 重新上报。'}
        </p>
      ) : failingChecks ? (
        <p className="warn">修复失败项并通过所有必需检查后才能提交代码评审。</p>
      ) : null}
    </section>
  )
}
