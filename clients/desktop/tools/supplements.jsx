import React, { useEffect, useState } from 'react'
import { request } from './runtime.jsx'

function useRead(state, name, endpoint) {
  const [data, show] = useState()
  const [attempt, refresh] = useState(0)
  useEffect(() => {
    let live = true
    show(undefined)
    if (endpoint)
      request(state, name, '/sessions/' + state.current + '/' + endpoint).then(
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
  }, [endpoint, attempt, state.current, state.epoch, state.hint.revision])
  return [data, () => refresh(attempt + 1)]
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
export function Supplement({ state, mode, open }) {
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
          <button onClick={retry}>刷新</button>
        </div>
      )}
      {(!search || query) && <Status data={data} retry={retry} />}
      {search &&
        data?.matches?.map((x, i) => (
          <button key={i} className="match" onClick={() => open('files', x.path)}>
            <b>
              {x.path}
              {x.line ? ' · ' + x.line : ''}
            </b>
            {!!x.line && <code>{x.text}</code>}
          </button>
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
      {Array.isArray(data) &&
        data.map((x) => (
          <details key={x.key} className="match">
            <summary>
              {x.path} · {new Date(x.created).toLocaleString()}
              {x.content.truncated ? ' · 截断预览' : ''}
            </summary>
            <pre>{x.content.text}</pre>
          </details>
        ))}
      {data?.matches?.length === 0 && <p>没有找到匹配项。</p>}
      {data?.commits?.length === 0 && <p>此仓库尚无提交。</p>}
      {data?.length === 0 && <p>尚无产物。打开文件，在工作区菜单中选择“保存为文本产物”。</p>}
    </div>
  )
}
