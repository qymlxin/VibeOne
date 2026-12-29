import { useEffect, useRef } from 'react'
import type { NotificationPage } from '../../../packages/contracts/notifications.ts'
import { useApp, useEndpoint, failure } from './api.ts'
import { NotificationList, type Filter } from './notification-view.tsx'
import { Modal, PageShell } from './ui.tsx'
import { actionText } from './labels.ts'

function useFeed({ kind, unread, offset }: Filter) {
  const { ws, workspaceStale, refresh } = useApp()
  const params = new URLSearchParams({
    kind,
    state: unread ? 'unread' : 'all',
    offset: String(offset),
  })
  const { data, error, refetch } = useEndpoint<NotificationPage>('/notifications?' + params)
  // Project changes already invalidate data. Another tab's private receipt and UTC rollover
  // have no project event, so check the existing workspace poll without a second timer.
  const observed = ws.notificationRevision + '?' + params
  const checked = useRef('')
  useEffect(() => {
    if (!data || checked.current === observed) return
    checked.current = observed
    if (data.revision !== ws.notificationRevision) void refetch({ cancelRefetch: false })
  }, [data, observed, ws.notificationRevision, refetch])
  return {
    data,
    failed: workspaceStale || !!error,
    reload: () => {
      if (workspaceStale) void refresh()
      else void refetch()
    },
  }
}
export function Notifications() {
  const { ws, go, apply } = useApp()
  return (
    <PageShell subtitle="仅你可见。打开通知将标为已读，时间均为 UTC。">
      <NotificationList
        project={ws.project.name}
        Modal={Modal}
        feed={useFeed}
        eventName={(type) => actionText({ type })}
        visit={(id, tab) => (tab === 'incidents' ? go('incidents', id) : go('work', id, tab))}
        mark={async ({ through, stamp, today }, row) => {
          const boundary = { through, stamp, today }
          try {
            await apply(
              row
                ? { type: 'notification.read', id: row.id, ...boundary }
                : { type: 'notification.readAll', ...boundary },
            )
          } catch (error) {
            throw new Error(failure(error))
          }
        }}
      />
    </PageShell>
  )
}
