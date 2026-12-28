import React, { useState } from 'react'

function Operations({ sessionId, request, fileTarget }) {
  const api = '/sessions/' + sessionId + '/'
  const [path, type] = useState(fileTarget?.path ?? '')
  const [text, draft] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [message, status] = useState('')
  const bytes = new TextEncoder().encode(text).length
  async function act(action) {
    if (busy) return
    wait(true)
    fail('')
    status('')
    try {
      if (action === 'create') {
        await request(api + 'create', { path, text })
        draft('')
        status('已新建 ' + path)
      }
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="file-operations" aria-label="文件操作">
      <div className="path-line">
        <input
          aria-label="操作文件路径"
          value={path}
          placeholder="相对路径，如 src/notes.txt"
          disabled={busy}
          maxLength={1024}
          onChange={(e) => type(e.target.value)}
        />
      </div>
      {busy && <p role="status">正在处理…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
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
