import { useMemo } from 'react'
import { allowed, type Requirement } from '../../../packages/contracts/model.ts'
import { reviewerOptions } from '../../../packages/contracts/reviewer-options.ts'
import { useApp } from './api.ts'
import { ReviewerView } from './reviewer-view.tsx'

export function Reviewers({
  item,
  preview,
  stale,
  changed,
}: {
  item: Requirement
  preview?: boolean
  stale?: boolean
  changed?: boolean
}) {
  const { ws, workspaceStale, go, refresh } = useApp()
  const submitter = preview ? ws.member.id : undefined
  const options = useMemo(
    () => reviewerOptions(item, ws.members, ws.separateReviews, submitter),
    [item, ws.members, ws.separateReviews, submitter],
  )
  if (!options) return null
  return (
    <ReviewerView
      key={item.id + '/' + options.stage}
      options={options}
      admin={allowed(ws.member, 'admin')}
      problem={changed ? 'changed' : stale || workspaceStale ? 'unavailable' : undefined}
      retry={() => void refresh()}
      manage={() => go('members')}
    />
  )
}
