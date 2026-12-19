import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { allowed } from '../../../packages/contracts/model.ts'
import type { FlowReport, FlowSelection } from '../../../packages/contracts/flow.ts'
import { request, useApp } from './api.ts'
import { Empty, PageShell } from './ui.tsx'
import { ProjectFlow } from './flow-view.tsx'

const initial: FlowSelection = { days: 30, scope: 'delivery', offset: 0 }
function Report() {
  const { url, sessionRevision, go, workspaceStale, refresh } = useApp()
  const [selection, change] = useState(initial)
  const { days, scope, offset, stage, revision } = selection
  const params = new URLSearchParams({ days: String(days), scope, offset: String(offset) })
  if (stage) params.set('stage', stage)
  if (revision) params.set('revision', revision)
  const path = '/flow?' + params.toString()
  const report = useQuery({
    queryKey: ['data', url, sessionRevision, path],
    queryFn: () => request<FlowReport>(url + path),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
  function reload() {
    if (scope !== 'delivery' || revision) change({ ...initial, days })
    else if (!workspaceStale) void report.refetch()
    if (workspaceStale) void refresh()
  }
  return (
    <ProjectFlow
      selection={selection}
      change={change}
      data={report.data}
      loading={report.isFetching}
      failed={!!report.error || workspaceStale}
      reload={reload}
      visit={(target, id, delivery) => go(target, id, delivery ? 'delivery' : undefined)}
    />
  )
}

export function FlowPage() {
  const { go, ws } = useApp()
  return (
    <PageShell
      subtitle="核对项目周期、生产发布和事件恢复记录，定位当前积压。"
      action={
        <button className="outline" onClick={() => go('releases')}>
          返回发布中心
        </button>
      }
    >
      {allowed(ws.member, 'product') ? (
        <Report key={ws.project.id} />
      ) : (
        <Empty>仅项目管理员和产品人员可以查看交付度量。</Empty>
      )}
    </PageShell>
  )
}
