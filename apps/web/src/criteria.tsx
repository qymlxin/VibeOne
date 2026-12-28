import type { Decision, Requirement } from '../../../packages/contracts/model.ts'
import { criteriaMap } from '../../../packages/contracts/criteria-map.ts'
import type { CompletionProof, TaskCheckpoint } from '../../../packages/contracts/task-proof.ts'
import { Checklist } from './checklist.tsx'
import { CriterionLinks, CoverageCount } from './criteria-view.tsx'
import { TaskProof } from './task-proof.tsx'
import { request, useApp } from './api.ts'
import { when } from './labels.ts'

export function OverviewStandards({ item }: { item: Requirement }) {
  const { go, ws } = useApp()
  const rows = criteriaMap(item.criteria, item.tasks)
  const linked = rows.some((row) => row.tasks.length)
  return (
    <>
      <h3>验收标准</h3>
      {linked && <CoverageCount rows={rows} />}
      <ol className="criteria">
        {rows.map((row) => (
          <li className="text" key={row.index}>
            {row.title}
            {linked && (
              <div>
                <CriterionLinks
                  row={row}
                  members={ws.members}
                  locate={(id) => go('work', item.id, 'tasks', id)}
                />
              </div>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}

export function AcceptanceByTask({
  item,
  decision,
  open,
}: {
  item?: Requirement
  decision?: Decision
  open?: (index: number) => void
}) {
  const { ws, url, sessionRevision, go } = useApp()
  const data = decision?.acceptance ?? item
  if (!data) return null
  const tasks = decision
    ? item?.designs.find((d) => d.revision === decision.designRevision)?.submittedPlan
    : item?.tasks
  const recorded = decision?.acceptance?.linkedTasks
  const rows =
    tasks && (!decision || recorded) ? criteriaMap(data.criteria, tasks, recorded) : undefined
  const proof =
    decision && item
      ? (prior: TaskCheckpoint) => (
          <TaskProof
            key={JSON.stringify([
              url,
              sessionRevision,
              ws.member.id,
              item.id,
              decision.revision,
              prior.id,
            ])}
            label="验收时的完成证据"
            prior={prior}
            revision={decision.revision}
            read={(revision, id) =>
              request<CompletionProof>(
                url + '/requirements/' + item.id + '/acceptance/' + revision + '/' + id,
              )
            }
          />
        )
      : undefined
  const locate = !decision && item ? (id: string) => go('work', item.id, 'tasks', id) : undefined
  return (
    <>
      {rows ? (
        <CoverageCount rows={rows} caption={decision ? '验收时覆盖' : '任务覆盖'} />
      ) : (
        <small>本轮验收未记录关联任务。</small>
      )}
      <Checklist
        criteria={data.criteria}
        results={data.checks ?? []}
        date={when}
        open={open}
        related={
          rows
            ? (i) => (
                <CriterionLinks row={rows[i]!} members={ws.members} locate={locate} proof={proof} />
              )
            : undefined
        }
      />
    </>
  )
}
