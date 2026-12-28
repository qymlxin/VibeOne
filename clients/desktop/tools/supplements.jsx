import React, { useEffect, useId, useRef, useState } from 'react'
import { request } from './runtime.jsx'

function useRead(state, name, endpoint, key) {
  const [data, show] = useState()
  const [attempt, refresh] = useState(0)
  const revision = endpoint === 'saved' || endpoint === 'snapshot' ? 0 : state.hint.revision
  useEffect(() => {
    let live = true
    show(undefined)
    if (endpoint)
      request(
        state,
        name,
        '/sessions/' + state.current + '/' + endpoint,
        key ? { key } : undefined,
      ).then(
        (result) => {
          if (live) show(result)
        },
        (err) => {
          if (live) show({ error: err.message })
        },
      )
    return () => {
      live = false
    }
  }, [endpoint, key, attempt, state.current, state.epoch, revision])
  return [data, () => refresh((n) => n + 1)]
}
function Status({ data, retry }) {
  if (!data) return <p role="status">正在读取…</p>
  if (data.error)
    return (
      <p role="alert">
        {data.error} <button onClick={retry}>重试</button>
      </p>
    )
  if (data.truncated) return <p role="status">受读取上限限制，仅展示部分结果。</p>
}
function Artifact({ state, item, group, refresh, open }) {
  const [expanded, expand] = useState(false)
  const [pending, deleting] = useState(false)
  const [error, fail] = useState('')
  const [preview, retry] = useRead(state, 'files', expanded ? 'snapshot' : '', item.key)
  async function remove() {
    if (pending) return
    deleting(true)
    fail('')
    try {
      const deleted = await request(state, 'files', '/sessions/' + state.current + '/forget', {
        key: item.key,
      })
      if (deleted) refresh()
    } catch {
      fail('无法删除本机副本，请刷新列表后重试。')
    } finally {
      deleting(false)
    }
  }
  return (
    <details className="match" name={group} onToggle={(e) => expand(e.currentTarget.open)}>
      <summary style={{ padding: '2px 0' }}>
        <b>{item.path}</b>
        <small style={{ marginLeft: 15 }}>
          {new Date(item.created).toLocaleString()} · {item.bytes.toLocaleString()} B
          {item.truncated ? ' · 已截断' : ''}
        </small>
      </summary>
      {expanded && (
        <>
          {!preview || preview.error ? (
            <Status data={preview} retry={retry} />
          ) : (
            <pre
              tabIndex={0}
              aria-label="本机产物正文"
              style={{
                background: 'var(--code-bg)',
                color: 'var(--code-fg)',
                borderRadius: 6,
                padding: 12,
                maxHeight: '36vh',
                whiteSpace: 'pre-wrap',
                font: "12px/1.65 'SF Mono', monospace",
              }}
            >
              {preview.text || '（空文件）'}
            </pre>
          )}
          {error && <div role="alert">{error}</div>}
          <div style={{ display: 'flex', justifyContent: 'end' }}>
            {state.enabled.includes('compare') && !item.truncated && (
              <button disabled={pending} onClick={() => open('compare', item.path, item.key)}>
                与当前文件对比
              </button>
            )}
            <button disabled={pending} style={{ color: 'var(--destructive)' }} onClick={remove}>
              {pending ? '等待确认…' : '删除本机副本'}
            </button>
          </div>
        </>
      )}
    </details>
  )
}

export function Supplement({ state, mode, open }) {
  const group = useId()
  const refreshButton = useRef(null)
  const [draft, type] = useState('')
  const [query, run] = useState('')
  const [text, full] = useState(false)
  const search = mode === 'search',
    history = mode === 'history'
  const [data, retry] = useRead(state, history ? 'changes' : 'files', search ? query : mode)
  return (
    <div className="supplement">
      {search ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            run('search?' + new URLSearchParams({ query: draft.trim(), text: String(text) }))
            retry()
          }}
        >
          <select
            value={String(text)}
            onChange={(e) => {
              full(e.target.value === 'true')
              run('')
            }}
            aria-label="搜索范围"
          >
            <option value="false">文件名</option>
            <option value="true">文本</option>
          </select>
          <input
            autoFocus
            aria-label="搜索工作目录"
            maxLength={120}
            value={draft}
            onChange={(e) => type(e.target.value)}
            placeholder="搜索工作目录…"
          />
          <button disabled={!draft.trim()}>搜索</button>
        </form>
      ) : (
        <div className="path-line">
          <b>{history ? '最近 20 次提交' : '本机文本产物'}</b>
          <button ref={refreshButton} onClick={retry}>
            刷新
          </button>
        </div>
      )}
      {(!search || query) && <Status data={data} retry={retry} />}
      {search &&
        data?.matches?.map((x, i) => (
          <div className="match-actions" key={i}>
            <button className="match" onClick={() => open('files', x.path)}>
              <b>
                {x.path}
                {x.line ? ' · ' + x.line : ''}
              </b>
              {!!x.line && <code>{x.text}</code>}
            </button>
            {state.enabled.includes('image') && /\.(?:png|jpe?g|gif|webp)$/i.test(x.path) && (
              <button onClick={() => open('image', x.path)} aria-label={'预览图片 ' + x.path}>
                图片
              </button>
            )}
            {state.enabled.includes('editor') && (
              <button onClick={() => open('editor', x.path)} aria-label={'编辑 ' + x.path}>
                编辑
              </button>
            )}
            {state.enabled.includes('compare') && (
              <button onClick={() => open('compare', x.path)} aria-label={'快照 ' + x.path}>
                快照
              </button>
            )}
            {state.enabled.includes('fileops') && (
              <button onClick={() => open('fileops', x.path)} aria-label={'操作 ' + x.path}>
                操作
              </button>
            )}
          </div>
        ))}
      {history &&
        data?.commits?.map((x) => (
          <div key={x.id} className="match">
            <b>{x.subject}</b>
            <small>
              <code>{x.id.slice(0, 9)}</code>　{x.author}　{new Date(x.date).toLocaleDateString()}
            </small>
          </div>
        ))}
      {Array.isArray(data) && (
        <>
          <small
            role="status"
            style={{
              display: 'block',
              padding: '8px 13px',
              background: 'var(--bg-subtle)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            已保存 {data.length} / 50 份 · 明文仅存本机，展开时读取正文。
          </small>
          {data.map((item) => (
            <Artifact
              key={item.key}
              item={item}
              state={state}
              group={group}
              open={open}
              refresh={() => {
                refreshButton.current?.focus()
                retry()
              }}
            />
          ))}
        </>
      )}
      {data?.matches?.length === 0 && <p>没有找到匹配项。</p>}
      {data?.commits?.length === 0 && <p>此仓库尚无提交。</p>}
      {data?.length === 0 && <p>尚无产物。打开文件，在工作区菜单中选择“保存为文本产物”。</p>}
    </div>
  )
}
