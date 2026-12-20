import type { Decision, Requirement } from '../../../packages/contracts/model.ts'
import {
  currentReturn,
  type CompletionProof,
  type ManualRework,
} from '../../../packages/contracts/rework.ts'
import { request, useApp } from './api.ts'
import { ReworkRecord } from './rework-view.tsx'

export function ReworkInfo({
  item,
  entry,
  openTask,
  review,
}: {
  item: Requirement
  entry: Decision | ManualRework
  openTask?: (task: string) => void
  review?: () => void
}) {
  const { ws, url, sessionRevision } = useApp()
  const read = (revision: number, task: string) =>
    request<CompletionProof>(url + '/requirements/' + item.id + '/rework/' + revision + '/' + task)
  return (
    <ReworkRecord
      key={JSON.stringify([
        url,
        sessionRevision,
        ws.member.id,
        item.id,
        entry.rework?.revision,
        entry.at,
      ])}
      entry={entry}
      tasks={item.tasks}
      members={ws.members}
      read={read}
      review={review}
      openTask={openTask}
    />
  )
}

export function CurrentRework({
  item,
  review,
  openTask,
}: {
  item: Requirement
  review: () => void
  openTask: (task: string) => void
}) {
  if (item.status === 'withdrawn' || item.stage !== 'development') return null
  const decision = currentReturn(item)
  return (
    <>
      {decision && <ReworkInfo item={item} entry={decision} review={review} openTask={openTask} />}
      {item.lastManualRework && (
        <ReworkInfo item={item} entry={item.lastManualRework} openTask={openTask} />
      )}
    </>
  )
}
