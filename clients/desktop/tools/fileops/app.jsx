import React, { useEffect, useState } from 'react'

function Operations({ sessionId, request, fileTarget }) {
  const api = '/sessions/' + sessionId + '/'
  const [path, type] = useState(fileTarget?.path ?? '')
  const [mode, select] = useState(fileTarget ? 'review' : 'create')
  const [file, preview] = useState()
  const [editor, choose] = useState('text')
  const [rows, list] = useState([])
  const [text, draft] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [message, status] = useState('')
  const bytes = new TextEncoder().encode(text).length
  useEffect(() => {
    if (fileTarget?.path) void act('review')
  }, [fileTarget])
  function switchTo(next) {
    select(next)
    fail('')
    status('')
    if (next === 'recovery') void act('recovery')
  }
  async function act(action, item) {
    if (busy) return
    wait(true)
    fail('')
    status('')
    try {
      if (action === 'create') {
        await request(api + 'create', { path, text })
        draft('')
        preview(undefined)
        status('已新建 ' + path)
      }
      if (action === 'review') {
        preview(undefined)
        const data = await request(api + 'file?path=' + encodeURIComponent(path))
        if (data.truncated || data.binary) throw Error('请选择完整的 UTF-8 文本，最大 256 KiB。')
        preview(data)
      }
      if (action === 'trash') {
        await request(api + 'trash', { path: file.path, original: file.text })
        preview(undefined)
        status('已移至本机恢复区')
        select('recovery')
      }
      if (action === 'external') {
        const result = await request(api + 'external', {
          path: file.path,
          original: file.text,
          editor,
        })
        status('已请求使用 ' + result.label + ' 打开文件。')
      }
      if (action === 'recover') {
        await request(api + 'recover', { key: item.key })
        status('已恢复 ' + item.path)
      }
      if (['recovery', 'trash', 'recover'].includes(action)) list(await request(api + 'recovery'))
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="file-operations" aria-label="文件操作">
      <div className="path-line">
        {[
          ['create', '新建'],
          ['review', '已有文件'],
          ['recovery', '恢复区'],
        ].map(([id, label]) => (
          <button key={id} disabled={busy} aria-pressed={mode === id} onClick={() => switchTo(id)}>
            {label}
          </button>
        ))}
      </div>
      {mode !== 'recovery' && (
        <div className="path-line">
          <input
            aria-label="操作文件路径"
            value={path}
            placeholder="相对路径，如 src/notes.txt"
            disabled={busy}
            maxLength={1024}
            onChange={(e) => {
              type(e.target.value)
              preview(undefined)
              status('')
              fail('')
            }}
          />
          {mode === 'review' && (
            <button disabled={busy || !path} onClick={() => act('review')}>
              预览文件
            </button>
          )}
        </div>
      )}
      {busy && <p role="status">正在处理…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {mode === 'create' && (
        <>
          <div className="path-line">
            <b>新建文本</b>
            <small>{bytes.toLocaleString()} B</small>
            <button
              className="create-file"
              disabled={busy || !path || bytes > 262144}
              onClick={() => act('create')}
            >
              新建文件
            </button>
          </div>
          <textarea
            aria-label="新文件内容"
            spellCheck={false}
            placeholder="可留空，最多 256 KiB…"
            disabled={busy}
            value={text}
            onChange={(e) => draft(e.target.value)}
          />
          <small>请使用已有目录。遇到同名文件将停止操作。</small>
          {bytes > 262144 && <p role="alert">超过 256 KiB，请缩短内容。</p>}
        </>
      )}
      {mode === 'review' &&
        (file ? (
          <>
            <div className="path-line">
              <b>{file.path}</b>
              <small>{file.size.toLocaleString()} B</small>
            </div>
            <pre aria-label="文件操作预览" tabIndex={0}>
              {file.text || '（空文件）'}
            </pre>
            <div className="path-line review-actions">
              <select
                aria-label="外部编辑器"
                value={editor}
                disabled={busy}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="text">文本编辑器</option>
                <option value="code">VS Code</option>
              </select>
              <button disabled={busy} onClick={() => act('external')}>
                外部打开
              </button>
              <button disabled={busy} onClick={() => act('trash')}>
                移至恢复区
              </button>
            </div>
            <small>移入后文件将离开原目录。请先保存其他草稿，恢复区仅在此设备保留。</small>
          </>
        ) : (
          <small>先预览本机文本文件，再选择操作。</small>
        ))}
      {mode === 'recovery' && (
        <>
          <div className="path-line">
            <b>本机恢复区 · {rows.length} / 50</b>
            <button disabled={busy} onClick={() => act('recovery')}>
              刷新恢复区
            </button>
          </div>
          <small>仅能恢复到原位置，不会覆盖同名文件。清除本机应用数据前请先恢复。</small>
          {!busy && !error && !rows.length && <p>恢复区是空的。</p>}
          {rows.map((row) => (
            <div key={row.key} className="path-line">
              <div>
                <b>{row.path}</b>
                <small>
                  {new Date(row.created).toLocaleString()} · {row.bytes} B
                </small>
              </div>
              <button
                disabled={busy}
                aria-label={'恢复 ' + row.path}
                onClick={() => act('recover', row)}
              >
                恢复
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
    panels.register('fileops', (props) => (
      <Operations {...props} request={services.workbench.request} />
    ))
  },
}
