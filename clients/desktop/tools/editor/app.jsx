import React, { useState, useEffect, useRef } from 'react'
import { Comparison } from '../TextReview.jsx'

const titleOf = (path) => path.split('/').at(-1)
const normalize = (text) => text.replaceAll('\r\n', '\n')
const wire = (base, text) => (base.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text)
function Editor({ sessionId, request, fileTarget, onTitle }) {
  const [path, type] = useState(fileTarget?.path ?? '')
  const [file, load] = useState()
  const [draft, change] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [saved, report] = useState(false)
  const [discard, confirm] = useState(false)
  const [preview, show] = useState(false)
  const editor = useRef(null)
  const review = useRef(null)
  function switchView(next) {
    confirm(false)
    show(next)
    requestAnimationFrame(() => (next ? review : editor).current?.focus())
  }
  const dirty = file && normalize(file.text) !== draft
  const text = dirty ? wire(file.text, draft) : file?.text
  const size = new TextEncoder().encode(text ?? '').byteLength
  const api = '/sessions/' + sessionId + '/'
  useEffect(() => {
    onTitle?.((dirty ? '● ' : '') + (file ? titleOf(file.path) : '编辑'))
  }, [file, dirty, onTitle])
  async function access(save, relative) {
    if (busy) return
    wait(true)
    report(false)
    fail('')
    confirm(false)
    try {
      const result = save
        ? await request(api + 'save', { path: file.path, original: file.text, text })
        : await request(api + 'file?path=' + encodeURIComponent(relative))
      if (
        result.binary ||
        result.truncated ||
        /\r(?!\n)/.test(result.text) ||
        (/\r\n/.test(result.text) && /(^|[^\r])\n/.test(result.text))
      )
        throw Error('只能编辑 256 KiB 内的完整 UTF-8 文本，请统一使用 LF 或 CRLF 换行。')
      show(false)
      load(result)
      type(result.path)
      change(normalize(result.text))
      report(save)
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (fileTarget) void access(false, fileTarget.path)
  }, [fileTarget])
  return (
    <section className="source-editor" aria-label="源码编辑">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!dirty && path) void access(false, path)
        }}
      >
        <input
          aria-label="相对文件路径"
          disabled={busy || dirty}
          placeholder="相对路径，如 src/index.ts"
          value={path}
          onChange={(e) => type(e.target.value)}
        />
        <button disabled={!path || dirty || busy}>读取文件</button>
      </form>
      {busy && <small role="status">正在处理…</small>}
      {error && <p role="alert">{error}</p>}
      {file ? (
        <>
          <div className="path-line">
            <b>{file.path}</b>
            <small>
              {dirty ? '未保存' : saved ? '已保存' : '原文'} · {size} B
            </small>
          </div>
          <textarea
            ref={editor}
            hidden={preview}
            aria-label="文件内容"
            spellCheck={false}
            readOnly={busy}
            value={draft}
            onChange={(e) => {
              report(false)
              change(e.target.value)
            }}
          />
          {preview && (
            <div
              className="editor-review"
              ref={review}
              role="region"
              aria-label="保存前差异"
              tabIndex={0}
            >
              <Comparison
                pair={{ snapshot: file.text, original: text, item: { path: file.path } }}
                labels={['打开时', '待保存']}
              />
            </div>
          )}
          {discard ? (
            <div className="path-line" role="group" aria-label="放弃草稿确认">
              <button onClick={() => switchView(false)}>继续编辑</button>
              <button onClick={() => access(false, file.path)}>放弃草稿并重新读取</button>
            </div>
          ) : (
            <div className="path-line">
              <button onClick={() => confirm(true)} disabled={!dirty || busy}>
                取消编辑
              </button>
              {dirty && (
                <button
                  onClick={() => switchView(!preview)}
                  disabled={busy || size > 262144}
                  aria-expanded={preview}
                >
                  {preview ? '继续编辑' : '预览差异'}
                </button>
              )}
              <button
                className="save-local"
                onClick={() => access(true)}
                disabled={!dirty || busy || size > 262144}
              >
                保存文件
              </button>
            </div>
          )}
          {size > 262144 && <small role="alert">内容超过 256 KiB。</small>}
        </>
      ) : (
        <p>输入本机工作目录中已有文本文件的相对路径。</p>
      )}
      <small>保存前需要本机确认。切换目录、会话、关闭标签或停用插件会丢弃未保存的修改。</small>
    </section>
  )
}
export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('editor', (props) => <Editor {...props} request={services.workbench.request} />)
  },
}
