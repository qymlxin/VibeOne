import { useRef, useState, type ReactNode } from 'react'
import {
  allowed,
  coordinator,
  reviewConflict,
  type Requirement,
} from '../../../packages/contracts/model.ts'
import {
  type Finding,
  findingLimit,
  findingOpen,
  reviewTargets,
} from '../../../packages/contracts/review-threads.ts'
import { useApp } from './api.ts'
import { Form, value, type Close } from './ui.tsx'
import {
  ReviewBoard,
  ReviewFields,
  findingLabels,
  type FindingMode,
} from './review-threads-view.tsx'

export function focusFindings() {
  const board = document.querySelector<HTMLElement>('.finding-board')
  if (board && !document.querySelector('[role=dialog]')) {
    board.focus({ preventScroll: true })
    board.scrollIntoView({ block: 'start' })
  }
}

function FindingForm({ mode, item, close }: Close & { item: Requirement; mode: FindingMode }) {
  const { apply } = useApp()
  const saved = useRef(false)
  const [title, submit] = findingLabels[mode.action]
  return (
    <Form
      focusAfterClose={() =>
        saved.current ? document.querySelector<HTMLElement>('.finding-board') : undefined
      }
      title={title}
      submit={submit}
      close={close}
      send={async (form, _, key) => {
        const ref = { id: item.id, version: item.version, note: value(form, 'note') }
        if (!ref.note) throw Error('请填写内容')
        await apply(
          mode.action === 'open'
            ? { type: 'review.open', ...ref, anchor: value(form, 'anchor') }
            : { type: 'review.respond', ...ref, action: mode.action, finding: mode.finding.id },
          key,
        )
        saved.current = true
      }}
    >
      <ReviewFields
        mode={mode}
        submitted={item.submittedRevision!}
        targets={mode.action === 'open' ? reviewTargets(item) : []}
      />
    </Form>
  )
}

export function ReviewFindings({
  item,
  version,
  locked,
  select,
  assist,
}: {
  item: Requirement
  version: number
  locked: boolean
  select: (n: number) => void
  assist: (note: string) => void
}) {
  const { ws } = useApp()
  const [dialog, open] = useState<ReactNode>()
  const latest = version === item.designs.at(-1)?.revision
  const active =
    latest && (item.stage === 'review' || item.stage === 'codeReview') && !!item.submittedRevision
  const items = (item.findings ?? []).filter((f) => latest || f.designRevision === version)
  if (!items.length && !active) return null
  const blocked = ws.separateReviews && reviewConflict(item, ws.member.id)
  const reply = active && !locked && coordinator(ws.member)
  const review = reply && allowed(ws.member, 'reviewer') && !blocked
  const limit = items.filter((f) => f.stage === item.stage).length >= findingLimit
  const reason = !latest
    ? '历史版本仅供查看。'
    : !active
      ? items.some(findingOpen)
        ? '修改后重新送审，评审人再核对这些问题。'
        : undefined
      : locked
        ? '当前需求暂停变更。'
        : !reply
          ? '当前身份仅可查看。'
          : blocked
            ? '你参与了本次送审或修改，可回复问题。请由其他评审人核对。'
            : !review
              ? '评审人可提出、解决或重开问题。你可以回复。'
              : limit
                ? '本类评审问题已达上限，仍可核对现有问题。'
                : undefined
  const canAsk =
    reply &&
    allowed(
      ws.member,
      'reviewer',
      'developer',
      ...(item.stage === 'review' ? ['product' as const] : []),
    )
  function send(f: Finding) {
    assist(
      '请只读分析评审问题 ' +
        f.id +
        ' · 方案 v' +
        f.designRevision +
        ' · 送审 #' +
        f.submittedRevision +
        ' · ' +
        f.label +
        '。请对照当前版本给出风险和复验方法，不能代替评审人签署。\n' +
        f.note,
    )
  }
  return (
    <>
      <ReviewBoard
        items={items}
        stage={item.stage}
        canAdd={review && !limit}
        canReview={review}
        canReply={reply}
        reason={reason}
        edit={(mode) => open(<FindingForm mode={mode} item={item} close={() => open(null)} />)}
        assist={canAsk ? send : undefined}
        jump={latest ? select : undefined}
        current={version}
      />
      {dialog}
    </>
  )
}
