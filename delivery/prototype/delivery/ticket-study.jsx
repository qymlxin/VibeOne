import { useCallback, useState } from 'react'
import { TicketDialog, ImportButton } from '../../apps/web/src/ticket-view.tsx'
import { BatchFilter, Provenance } from '../../apps/web/src/ticket-origin.tsx'
import { compareTickets, ticketKey, historyLimit } from '../../packages/contracts/ticket-imports.ts'
const previous = { line: 2, system: '原工单', ticket: 'T-2', title: '退款' }
export function TicketStudy({ Modal }) {
  const [opened, show] = useState(false)
  const [mode, change] = useState('normal')
  const [records, update] = useState([])
  const [batches, save] = useState([])
  const [filter, select] = useState('')
  const [dark, theme] = useState(false)
  const [retry, fail] = useState(false)
  const load = useCallback(
    async (offset) => {
      if (mode === 'historyError') throw Error('failed')
      const source =
        mode === 'pages'
          ? Array.from({ length: 21 }, (_, i) => ({
              id: crypto.randomUUID(),
              createdAt: '2026-12-10T14:15:00.000Z',
              by: { name: '同事 ' + i },
              added: 6,
              skipped: 2,
            }))
          : batches
      return { items: source.slice(offset, offset + historyLimit), offset, total: source.length }
    },
    [mode, batches],
  )
  async function preview(rows) {
    if (mode === 'previewError') throw Error('预览失败，请重试。')
    const found = compareTickets(rows, (row) => {
      const old = [previous, ...records.map((r) => r.row)].find(
        (r) => ticketKey(row) === ticketKey(r),
      )
      return old
        ? {
            row: old,
            state: old === previous ? 'linked' : 'pending',
            version: 1,
            requirement: old === previous ? 'VO-129' : undefined,
          }
        : undefined
    })
    return { ...found, token: found.added && !found.conflicts ? 'confirmed' : undefined }
  }
  async function commit(rows) {
    if (mode === 'retry' && !retry) {
      fail(true)
      throw Error('写入失败，可原样重试。')
    }
    const id = crypto.randomUUID()
    const summary = await preview(rows)
    const next = rows.flatMap((row, i) => (summary.items[i].status === 'add' ? [{ id, row }] : []))
    update([...next, ...records])
    save([
      {
        id,
        createdAt: '2026-12-19T15:14:00.000Z',
        by: { name: '林知夏' },
        added: next.length,
        skipped: summary.skipped,
      },
      ...batches,
    ])
    return id
  }
  const active = records.filter((r) => !filter || r.id === filter)
  return (
    <main style={{ maxWidth: 980, padding: '20px 16px', margin: 'auto' }}>
      <div className="ti-tools">
        <select
          aria-label="模拟状态"
          className="source-select"
          onChange={(e) => change(e.target.value)}
        >
          {Object.entries({
            normal: '正常',
            viewer: '观察者',
            stale: '过期',
            previewError: '预览失败',
            retry: '提交失败一次',
            historyError: '历史读取失败',
            pages: '多页',
          }).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <div
        className="heading"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 12, margin: '28px 0' }}
      >
        <div>
          <h1>收件箱</h1>
          <p style={{ lineHeight: 1.7, color: 'var(--text)' }}>
            归集工单与会话，保留每一条原始反馈。
          </p>
        </div>
        {mode !== 'viewer' && (
          <div className="ti-tools">
            <ImportButton open={() => show(true)} />
            <button className="primary">录入消息</button>
          </div>
        )}
      </div>
      {filter && <BatchFilter id={filter} clear={() => select('')} />}
      {active.map(({ id, row }) => (
        <article
          key={row.ticket + row.system}
          style={{ lineHeight: 1.7, overflowWrap: 'anywhere', padding: 16 }}
        >
          <strong>
            历史工单 · {row.system} · {row.ticket}
          </strong>
          <p>{row.title}</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{row.body}</p>
          <Provenance data={{ batch: id, line: row.line, opened: row.opened }} />
        </article>
      ))}
      {opened && (
        <TicketDialog
          Modal={Modal}
          project="星云商城 · VO"
          stale={mode === 'stale'}
          close={() => show(false)}
          showBatch={(id) => {
            show(false)
            select(id)
          }}
          preview={preview}
          save={commit}
          load={load}
        />
      )}
    </main>
  )
}
