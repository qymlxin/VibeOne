import { useCallback, useState } from 'react'
import type { IterationReport } from '../../../packages/contracts/iterations.ts'
import type { WorkloadPage, WorkloadQuery } from '../../../packages/contracts/workload.ts'
import type { Props } from './iteration-view.tsx'
import { request, useApp } from './api.ts'
import { Modal } from './ui.tsx'
import { WorkloadDialog } from './workload-dialog.tsx'
import { TeamStrip } from './workload-view.tsx'

export function TeamWorkload({ report, actions }: { report: IterationReport; actions: Props }) {
  const { url, go, notify } = useApp()
  const [review, select] = useState<IterationReport>()
  const endpoint = url + '/iterations/' + report.plan.id + '/workload?'
  const load = useCallback(
    (query: WorkloadQuery) => {
      const { view, scope, q, offset } = query
      const params = new URLSearchParams({ view, scope, q, offset: String(offset) })
      if (query.view === 'tasks' && query.owner) params.set('owner', query.owner)
      return request<WorkloadPage>(endpoint + params)
    },
    [endpoint],
  )
  const close = () => select(undefined)
  return (
    <>
      <TeamStrip summary={report.workload} closed={!!report.closed} show={() => select(report)} />
      {review?.workload && (
        <WorkloadDialog
          Modal={Modal}
          plan={review.plan}
          stamp={review.workload.stamp}
          closed={!!review.closed}
          editable={actions.editable && !report.closed}
          stale={actions.stale}
          changed={
            report.plan.version !== review.plan.version ||
            report.workload?.stamp !== review.workload.stamp
          }
          load={load}
          close={close}
          reload={() => {
            close()
            actions.reload()
          }}
          visit={(id, task) => {
            close()
            go('work', id, task ? 'tasks' : 'overview', task)
          }}
          commit={async (input, key) => {
            await actions.commit(input, key)
            close()
            notify('分工上限变更已记录')
          }}
        />
      )}
    </>
  )
}
