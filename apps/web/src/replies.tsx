import { useRef, useState } from 'react'
import { allowed } from '../../../packages/contracts/model.ts'
import type { ReplyItem, ReplyRow, ReplyPage } from '../../../packages/contracts/reply-page.ts'
import { request, useApp, failure } from './api.ts'
import { DefinitionForm } from './forms.tsx'
import { Modal } from './ui.tsx'
import { RepliesButton, ReplyView } from './replies-view.tsx'

type Follow = { item: ReplyItem; row: ReplyRow }

export function ReplyEntry({ scope }: { scope?: string }) {
  const { url, ws, apply, go, notify } = useApp()
  const [panel, open] = useState<'review' | Follow>()
  const entry = useRef<HTMLElement | null>(null)
  if (!allowed(ws.member, 'product') || ws.sourceReplies === undefined) return null

  function launch() {
    notify('')
    entry.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    open('review')
  }
  function close() {
    open(undefined)
    requestAnimationFrame(() => entry.current?.focus())
  }

  return (
    <>
      {scope ? (
        <button type="button" className="link" onClick={launch}>
          业务回复
        </button>
      ) : (
        <RepliesButton count={ws.sourceReplies} open={launch} />
      )}
      {panel === 'review' ? (
        <ReplyView
          Modal={Modal}
          close={close}
          scope={scope}
          load={(reviewed, offset) => {
            const params = new URLSearchParams({
              status: reviewed ? 'reviewed' : 'pending',
              offset: String(offset),
            })
            if (scope) params.set('requirement', scope)
            return request<ReplyPage>(url + '/source-replies?' + params)
          }}
          act={async (action, key) => {
            try {
              return await apply(action, key)
            } catch (error) {
              throw Error(failure(error))
            }
          }}
          visit={(id) => {
            close()
            go('work', id, 'overview')
          }}
          follow={(item, row) => open({ item, row })}
        />
      ) : panel ? (
        <DefinitionForm origin={panel.item} sourceReply={panel.row} close={close} />
      ) : null}
    </>
  )
}
