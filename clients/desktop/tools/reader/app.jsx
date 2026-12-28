import React, { createElement, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Code2, RotateCcw, BookOpenText } from 'lucide-react'

function Sample({ children }) {
  const sample = useRef(null)
  function select() {
    const range = new Range()
    range.selectNodeContents(sample.current)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }
  return (
    <pre>
      <button type="button" onClick={select}>
        选中代码
      </button>
      <span ref={sample}>{children}</span>
    </pre>
  )
}
function contents(children, open) {
  return children.map((item, key) => {
    if (typeof item === 'string') return item
    const kids = contents(item.children, open)
    if (item.tag === 'pre') return <Sample key={key}>{kids}</Sample>
    if (item.tag === 'local')
      return (
        <button
          key={key}
          className="doc-link"
          type="button"
          onClick={() => open(item.target)}
          title={item.target}
        >
          {kids}
          <small> → {item.target}</small>
        </button>
      )
    return createElement(item.tag, { key }, kids.length ? kids : undefined)
  })
}
function Diagram({ file }) {
  const [tone, set] = useState('网格')
  const [replay, play] = useState(0)
  const [error, fail] = useState(false)
  const [ready, start] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const data = useMemo(
    () =>
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(file.text + '\n<!-- VibeOne ' + replay + ' -->'),
    [file, replay],
  )
  return (
    <>
      <div className="path-line">
        <label>
          画布{' '}
          <select aria-label="画布背景" value={tone} onChange={(e) => set(e.target.value)}>
            <option>网格</option>
            <option>浅色</option>
            <option>深色</option>
          </select>
        </label>
        <button
          onClick={() => {
            fail(false)
            start(true)
            play(replay + 1)
          }}
        >
          <RotateCcw />
          {ready ? '重播' : '显示图片'}
        </button>
      </div>
      {!ready ? (
        <p role="status">已按减少动态效果的设置暂停显示。图片可能含动画。</p>
      ) : error ? (
        <p role="alert">图示无法打开。请检查源码或重新读取。</p>
      ) : (
        <div className="doc-art" tabIndex={0} data-tone={tone}>
          <img
            key={replay}
            src={data}
            draggable={false}
            alt={file.path}
            onError={() => fail(true)}
          />
        </div>
      )}
    </>
  )
}

function Reader({ fileTarget, sessionId, onTitle, visible, request }) {
  const initial = fileTarget?.path ?? ''
  const [path, type] = useState(initial)
  const [job, read] = useState(() => (initial ? { path: initial, trail: [] } : null))
  const [data, set] = useState(null)
  const [error, fail] = useState('')
  const [raw, source] = useState(false)
  const [busy, wait] = useState(!!initial)
  const trail = job?.trail ?? []
  const label = useRef(null)
  const rawLabel = useRef(null)
  const field = useRef(null)
  const title = useRef(onTitle)
  title.current = onTitle
  useEffect(() => {
    if (!job || !job.path) return
    let live = true,
      worker,
      deadline
    const dispose = () => {
      clearTimeout(deadline)
      worker?.terminate()
    }
    async function load() {
      let file
      try {
        file = await request(
          '/sessions/' + sessionId + '/file?path=' + encodeURIComponent(job.path),
        )
      } catch (e) {
        if (live) {
          fail(e.message.replace(/^.*Error: /, ''))
          wait(false)
          field.current?.focus()
        }
        return
      }
      if (!live) return
      const fallback = { kind: 'unsupported' }
      function finish(model) {
        dispose()
        if (!live) return
        live = false
        set({ file, model })
        source(model.kind === 'unsupported')
        wait(false)
        title.current?.(file.path.split('/').at(-1))
      }
      try {
        worker = new Worker(new URL('./reader-parse.js', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }) => finish(data)
        worker.onerror = (event) => {
          event.preventDefault()
          finish(fallback)
        }
        deadline = setTimeout(() => finish(fallback), 2500)
        worker.postMessage({ path: file.path, text: file.text })
      } catch {
        finish(fallback)
      }
    }
    void load()
    return () => {
      live = false
      dispose()
    }
  }, [job, sessionId, request])
  function open(next, history = [], navigate = false) {
    if (busy || !next.trim()) return
    type(next)
    wait(true)
    set(null)
    fail('')
    source(false)
    read({ path: next, trail: history, navigate })
  }
  const { file, model } = data ?? {}
  const unsupported = model?.kind === 'unsupported'
  useEffect(() => {
    if (job?.navigate && data) (unsupported ? rawLabel : label).current?.focus()
  }, [data, job, unsupported])
  return (
    <section className="local-reader" aria-label="文档阅读">
      <form
        className="path-line"
        onSubmit={(e) => {
          e.preventDefault()
          open(path, path === job?.path ? trail : [])
        }}
      >
        {trail.length > 0 && (
          <button
            type="button"
            disabled={busy}
            title={trail.at(-1)}
            onClick={() => open(trail.at(-1), trail.slice(0, -1), true)}
          >
            <ArrowLeft />
            返回
          </button>
        )}
        <input
          ref={field}
          autoFocus={!initial}
          aria-label="文档相对路径"
          value={path}
          readOnly={busy}
          maxLength={1024}
          placeholder="docs/guide.md"
          onChange={(e) => type(e.target.value)}
        />
        <button disabled={busy || !path.trim()}>
          {error && path === job.path ? '重试' : file?.path === path ? '重新读取' : '读取文档'}
        </button>
      </form>
      {busy && <p role="status">正在读取文档…</p>}
      {error && <p role="alert">{error}</p>}
      {!data && !busy && !error && (
        <p>输入 Markdown、MDX、HTML 或 SVG 的相对路径。仅支持 256 KiB 以内的 UTF-8 文档。</p>
      )}
      {data && (
        <>
          <div className="path-line">
            <button
              ref={label}
              disabled={unsupported}
              aria-pressed={!raw}
              onClick={() => source(false)}
            >
              <BookOpenText />
              阅读
            </button>
            <button ref={rawLabel} aria-pressed={raw} onClick={() => source(true)}>
              <Code2 />
              源码
            </button>
            <small>
              {unsupported ? '仅源码' : model.kind === 'empty' ? '空文档' : model.kind} ·{' '}
              {file.size.toLocaleString()} B
            </small>
          </div>
          {unsupported && <p role="alert">内容超出预览范围或暂时无法排版，已切换到源码。</p>}
          {path !== file.path && <p role="status">当前仍显示 {file.path}</p>}
          {raw ? (
            <pre className="doc-raw" tabIndex={0} aria-label="文档源码">
              {file.text || '（空文件）'}
            </pre>
          ) : model.kind === 'empty' ? (
            <p role="status">文档为空。</p>
          ) : model.kind === 'SVG' ? (
            visible && <Diagram file={file} />
          ) : (
            <article tabIndex={0} aria-label="排版内容">
              {model.content.length ? (
                contents(model.content, (target) =>
                  open(target, [...trail.slice(-15), file.path], true),
                )
              ) : (
                <p>没有可排版的内容，可切换到源码。</p>
              )}
            </article>
          )}
        </>
      )}
      <footer>仅在本机阅读 · 不执行脚本或加载外部资源</footer>
    </section>
  )
}

export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('reader', (props) => <Reader {...props} request={services.workbench.request} />)
  },
}
