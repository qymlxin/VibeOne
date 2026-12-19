import { useEffect, useState } from 'react'
import { allowed } from '../../../packages/contracts/model.ts'
import type {
  IterationList,
  IterationReport,
  Backlog,
} from '../../../packages/contracts/iterations.ts'
import { useApp, useEndpoint } from './api.ts'
import { Empty, Form, PageShell, Waiting } from './ui.tsx'
import { IterationIndex, IterationDetail, type Props } from './iteration-view.tsx'
import { TeamWorkload } from './team-workload.tsx'

function useBacklog(q: string, offset: number) {
  const params = new URLSearchParams({ q, offset: String(offset) })
  const backlog = useEndpoint<Backlog>('/iterations/backlog?' + params)
  return { data: backlog.data, error: backlog.error, reload: () => void backlog.refetch() }
}
function useActions(stale: boolean, reload: () => void): Props {
  const { ws, workspaceStale, go, apply, refresh } = useApp()
  return {
    Form,
    visit: go,
    useBacklog,
    editable: allowed(ws.member, 'product'),
    stale: workspaceStale || stale,
    reload: () => {
      reload()
      if (workspaceStale) void refresh()
    },
    commit: async (c, key) => {
      try {
        return await apply(c, key)
      } catch (error) {
        void refresh()
        throw error
      }
    },
  }
}
function List({ history }: { history: boolean }) {
  const [offset, jump] = useState(0)
  const list = useEndpoint<IterationList>(
    '/iterations?status=' + (history ? 'closed' : 'open') + '&offset=' + offset,
    60000,
  )
  const props = useActions(!!list.error, () => void list.refetch())
  useEffect(() => {
    if (offset && list.data && !list.data.items.length) jump(0)
  }, [offset, list.data])
  return list.data ? (
    <IterationIndex {...props} data={list.data} history={history} jump={jump} />
  ) : (
    <Waiting error={list.error} retry={list.refetch} />
  )
}
function Report({ id }: { id: string }) {
  const report = useEndpoint<IterationReport>('/iterations/' + id, 60000)
  const props = useActions(!!report.error, () => void report.refetch())
  return report.data ? (
    <IterationDetail
      {...props}
      report={report.data}
      team={<TeamWorkload report={report.data} actions={props} />}
    />
  ) : (
    <Waiting error={report.error} retry={report.refetch} />
  )
}
export function Iterations() {
  const {
    current: { id },
    go,
  } = useApp()
  return (
    <PageShell subtitle="按 UTC 日期安排交付范围，结项时保留实际进度。">
      {!id || id === 'history' ? (
        <List history={id === 'history'} />
      ) : /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ? (
        <Report id={id} />
      ) : (
        <Empty
          action={
            <button type="button" className="link" onClick={() => go('iterations')}>
              返回迭代列表
            </button>
          }
        >
          迭代编号无效。
        </Empty>
      )}
    </PageShell>
  )
}
