import { useEffect, useRef, useState } from 'react'
import type {
  DraftList,
  DraftTarget,
  OpenDraft,
  ReviewedDraft,
} from '../../../packages/contracts/intake-drafts.ts'
import type { Intake } from '../../../packages/contracts/model.ts'
import { sourceText, when } from './labels.ts'
import { useApp, useEndpoint, request, failure } from './api.ts'
import { Form, Modal, Pager, Waiting, type Close } from './ui.tsx'
import { ExcerptConsent, prepareCopies, type Choices } from './excerpt-view.tsx'
import { DraftReadout, DraftShelf, type ShelfItem } from './draft-review.tsx'

const providers = { enterprise: '企业接口', ark: '火山方舟', bailian: '阿里云百炼' }
type Review = Close & { review: (draft: OpenDraft) => void }
export function original(entry: Intake) {
  return { ...entry, channel: sourceText[entry.source], when: when(entry.createdAt) }
}

async function proofFor(copies: ReturnType<typeof prepareCopies>) {
  if (!copies.shortened) return
  const text = new TextEncoder().encode(JSON.stringify(copies.messages))
  const bytes = await crypto.subtle.digest('SHA-256', text)
  const sha256 = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
  return { ranges: copies.ranges, sha256 }
}

export function RequestDraft({
  entries,
  choices,
  choose,
  target,
  review,
  close,
}: Review & {
  entries: Intake[]
  target: DraftTarget
  choices: Choices
  choose: (next: Choices) => void
}) {
  const { ws, url, refresh, workspaceStale } = useApp()
  const [accepted, accept] = useState(false)
  const [failed, lock] = useState(false)
  const [active, edit] = useState<number>()
  const copies = prepareCopies(entries.map(original), choices)
  const changed = ws.draftTarget?.revision !== target.revision || workspaceStale
  useEffect(() => {
    if (changed) accept(false)
  }, [changed])
  return (
    <Form
      title="核对发送内容"
      submit={'发送至' + providers[target.provider]}
      close={close}
      disabled={!accepted || active !== undefined || copies.invalid || changed || failed}
      send={async (_data, _action, key) => {
        try {
          const draft = await request<ReviewedDraft>(url + '/draft', {
            items: entries.map((e) => e.id),
            versions: entries.map((e) => e.version),
            target: target.revision,
            request: key,
            excerpts: await proofFor(copies),
          })
          review({ draft, entries })
        } catch (err) {
          lock(true)
          throw Error(failure(err).replace(/[。.]$/, '') + '。关闭后可在「我的草稿」核对请求记录。')
        } finally {
          void refresh()
        }
      }}
    >
      <ExcerptConsent
        service={target.origin}
        copies={copies}
        changed={changed}
        checked={accepted}
        accept={accept}
        editor={{
          active,
          change: (next) => {
            accept(false)
            edit(next)
          },
          revise: (key, ranges) => {
            accept(false)
            choose(new Map(choices).set(key, ranges))
          },
          locked: failed || changed,
        }}
      />
    </Form>
  )
}

export function DraftEvidence({
  record,
  expanded = false,
}: {
  record: OpenDraft
  expanded?: boolean
}) {
  const { draft, entries } = record
  const { receipt } = draft
  return (
    <DraftReadout
      expanded={expanded}
      entries={entries.map(original)}
      draft={{
        ...draft,
        receipt: {
          actor: receipt.actor,
          request: receipt.provider === 'enterprise' ? receipt.request : undefined,
          when: when(receipt.at),
          name: providers[receipt.provider],
          references: receipt.references,
          excerpts: receipt.excerpts,
        },
      }}
    />
  )
}

export function AdoptedDraft({ id, close }: Close & { id: string }) {
  const query = useEndpoint<OpenDraft>('/drafts/' + id)
  return (
    <Modal title="建单时的整理草稿" close={close} wide>
      {query.data ? (
        <DraftEvidence record={query.data} expanded />
      ) : (
        <Waiting error={query.error} retry={query.refetch} />
      )}
    </Modal>
  )
}

export function PersonalDrafts({ review, close }: Review) {
  const { apply, url, ws } = useApp()
  const [offset, jump] = useState(0)
  const query = useEndpoint<DraftList>('/drafts?offset=' + offset, 15_000)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [notice, inform] = useState('')
  const lock = useRef(false),
    issue = useRef<HTMLParagraphElement>(null)
  const data = query.data
  useEffect(() => {
    if (data && offset && !data.items.length) jump(Math.max(0, offset - 20))
  }, [offset, data])
  useEffect(() => {
    if (error) issue.current?.focus()
  }, [error])
  async function act(row: ShelfItem, discard = false) {
    if (lock.current) return
    lock.current = true
    wait(true)
    report('')
    inform('')
    try {
      if (discard) {
        await apply({ type: 'intake.discardDraft', id: row.id, version: row.version })
        inform('草稿已丢弃，原始收件已保留')
      } else {
        const record = await request<OpenDraft>(url + '/drafts/' + row.id)
        review(record)
        close()
      }
    } catch (err) {
      report(failure(err))
      void query.refetch()
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <Modal title="我的草稿" close={close} busy={busy} wide>
      {!data || query.error ? (
        <Waiting error={query.error} retry={query.refetch} />
      ) : (
        <>
          {error && (
            <p tabIndex={-1} ref={issue} className="error" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          <DraftShelf
            key={offset}
            disabled={busy}
            enabled={!!ws.draftBot}
            rows={data.items.map((row) => ({
              ...row,
              title: row.title ?? '整理请求 · ' + row.id.slice(0, 8),
              service: providers[row.provider],
              request: row.provider === 'enterprise' ? row.id : undefined,
              at: when(row.at),
            }))}
            drop={(row) => void act(row, true)}
            select={(row) => void act(row)}
          />
          <Pager page={data} jump={jump} size={20} />
        </>
      )}
    </Modal>
  )
}
