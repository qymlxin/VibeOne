import React, { useEffect, useState } from 'react'
import { PierreDiff } from 'vibeone-plugins/changes/src/PierreCode.jsx'
import { ArrowLeft, Trash2, RefreshCw } from 'lucide-react'

const info = (row) =>
  new Date(row.created).toLocaleString() + ' · ' + row.bytes.toLocaleString() + ' B'
const limit = (text) => text.length > 40000 || text.split('\n', 1001).length > 1000
function Comparison({ pair }) {
  const { original, snapshot, item } = pair
  const [raw, toggle] = useState(false)
  if (original === snapshot) return <p role="status">快照与当前文件完全一致。</p>
  // Large generated files and newline-only edits need a bounded, unambiguous preview.
  const basic =
    limit(original) ||
    limit(snapshot) ||
    original.replaceAll('\r', '') === snapshot.replaceAll('\r', '')
  return (
    <>
      <div className="path-line">
        <small>快照 → 当前文件</small>
        {!basic && (
          <button onClick={() => toggle(!raw)}>{raw ? '查看差异' : '查看完整文本'}</button>
        )}
      </div>
      {basic || raw ? (
        [
          ['快照', snapshot],
          ['当前文件', original],
        ].map(([label, text]) => (
          <div key={label} className="plain-review">
            <small>
              {label} · {new TextEncoder().encode(text).length} B ·{' '}
              {text.endsWith('\n') ? '末尾有换行' : '末尾无换行'}
            </small>
            <pre tabIndex={0}>{text.replaceAll('\r', '␍') || '（空文件）'}</pre>
          </div>
        ))
      ) : (
        <PierreDiff path={item.path} oldText={snapshot} newText={original} />
      )}
    </>
  )
}
function Compare({ sessionId, request, fileTarget, onTitle }) {
  const api = '/sessions/' + sessionId + '/'
  const [rows, list] = useState([])
  const [pair, select] = useState()
  const [path, type] = useState(fileTarget?.path ?? '')
  const [busy, wait] = useState(false)
  const [message, status] = useState('')
  const [error, fail] = useState('')
  async function compare(item) {
    const [current, saved] = await Promise.all([
      request(api + 'file?path=' + encodeURIComponent(item.path)),
      request(api + 'snapshot', { key: item.key }),
    ])
    if (saved.path !== current.path || saved.truncated || current.truncated || current.binary)
      throw Error('需要完整的 UTF-8 文本才能比较，最大 256 KiB。')
    select({ item, original: current.text, snapshot: saved.text })
  }
  async function act(action, item) {
    if (busy) return
    wait(true)
    fail('')
    status('')
    try {
      if (action === 'compare') return await compare(item)
      if (action === 'restore') {
        await request(api + 'restore', {
          key: pair.item.key,
          original: pair.original,
          snapshot: pair.snapshot,
        })
        status('已还原，原来的内容已保存为新快照。')
        select(undefined)
      }
      if (action === 'record') {
        await request(api + 'artifacts', { key: crypto.randomUUID(), path })
        status('已记录本机快照。')
      }
      if (action === 'forget' && (await request(api + 'forget', { key: item.key })))
        status('已移除本机副本。')
      const data = await request(api + 'saved')
      list(data)
      if (action === 'initial' && fileTarget?.key) {
        const target = data.find((x) => x.key === fileTarget.key)
        if (target) await compare(target)
      }
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void act('initial')
  }, [])
  useEffect(() => {
    onTitle?.(pair ? '对比 · ' + pair.item.path.split('/').at(-1) : '对比')
  }, [pair, onTitle])
  return (
    <section className="snapshot-compare" aria-label="快照对比">
      {pair ? (
        <div className="path-line">
          <button
            disabled={busy}
            onClick={() => {
              select(undefined)
              void act('refresh')
            }}
            aria-label="返回快照列表"
          >
            <ArrowLeft />
          </button>
          <b>{pair.item.path}</b>
          <button disabled={busy} onClick={() => act('compare', pair.item)}>
            重新对比
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void act('record')
          }}
        >
          <input
            aria-label="快照文件路径"
            placeholder="相对文件路径"
            value={path}
            onChange={(e) => type(e.target.value)}
            maxLength={1024}
          />
          <button disabled={!path || busy}>记录快照</button>
          <button
            type="button"
            aria-label="刷新快照"
            disabled={busy}
            onClick={() => act('refresh')}
          >
            <RefreshCw />
          </button>
        </form>
      )}
      {busy && <p role="status">正在处理…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {pair ? (
        <>
          <div className="path-line">
            <small>{info(pair.item)}</small>
            <button
              className="apply-snapshot"
              disabled={busy || pair.original === pair.snapshot}
              onClick={() => act('restore')}
            >
              还原快照
            </button>
          </div>
          <small>还原前会保留当前文本，不更改 Git 暂存区或提交。</small>
          <Comparison key={pair.item.key} pair={pair} />
        </>
      ) : (
        <>
          <small>共 {rows.length} / 50 份 · 与文本产物共用本机副本。</small>
          {rows.length === 0 && !busy && !error && <p>输入文件路径，记录当前版本以便稍后对比。</p>}
          {rows.map((row) => (
            <div className="path-line" key={row.key}>
              <div>
                <b>{row.path}</b>
                <small>
                  {info(row)}
                  {row.truncated ? ' · 已截断' : ''}
                </small>
              </div>
              <button
                disabled={busy || row.truncated}
                onClick={() => act('compare', row)}
                aria-label={'对比 ' + row.path}
              >
                对比
              </button>
              <button
                disabled={busy}
                onClick={() => act('forget', row)}
                aria-label={'删除快照 ' + row.path}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('compare', (props) => (
      <Compare {...props} request={services.workbench.request} />
    ))
  },
}
