import { useCallback, useState } from 'react'
import { allowed } from '../../../packages/contracts/model.ts'
import type { OwnershipFilter, OwnershipPage } from '../../../packages/contracts/ownership.ts'
import { request, useApp } from './api.ts'
import { Modal } from './ui.tsx'
import { HandoverDialog } from './ownership-view.tsx'
export { WorkHandoverButton } from './ownership-view.tsx'

// Keep the receipt visible even when a successful transfer removes the current
// requirement from the personal queue during refresh.
export function useHandover() {
  const { ws, url, sessionRevision, workspaceStale, apply, refresh, go } = useApp()
  const [initial, show] = useState<OwnershipFilter & { name?: string }>()
  const close = () => show(undefined)
  const load = useCallback(
    (scope: OwnershipFilter, offset: number) =>
      request<OwnershipPage>(
        url + '/ownership?' + new URLSearchParams({ ...scope, offset: String(offset) }),
      ),
    [url],
  )
  const dialog = initial && allowed(ws.member, 'product') && (
    <HandoverDialog
      key={sessionRevision}
      Modal={Modal}
      project={ws.project.name + ' · ' + ws.project.id}
      members={ws.members}
      stale={workspaceStale}
      initial={initial}
      load={load}
      save={async (command, key) => {
        try {
          return await apply(command, key)
        } catch (error) {
          if (!(error instanceof TypeError)) void refresh()
          throw error
        }
      }}
      close={close}
      visit={(id, tasks) => {
        close()
        go('work', id, tasks ? 'tasks' : 'overview')
      }}
    />
  )
  return { dialog, open: show }
}
