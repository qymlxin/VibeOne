import React, { useEffect, useRef, useState } from 'react'
import { PierreDiff } from 'vibeone-plugins/changes/src/PierreCode.jsx'

function Patch({ file, workbench, sessionId, selected, initial, revision }) {
  const [open, setOpen] = useState(initial)
  const [index, stage] = useState(false)
  const [attempt, retry] = useState(0)
  const [result, set] = useState()
  const node = useRef(null)
  const staged = !!file.staged && (!file.unstaged || index)
  useEffect(() => {
    if (selected) {
      setOpen(true)
      node.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [selected])
  useEffect(() => {
    if (!open) return
    let live = true
    set(undefined)
    const params = new URLSearchParams({ path: file.path, staged: String(staged) })
    workbench
      .call('/sessions/' + sessionId + '/' + (file.untracked ? 'file' : 'diff') + '?' + params)
      .then(
        (value) => {
          if (live) set(value)
        },
        (e) => {
          if (live) set({ error: e.message })
        },
      )
    return () => {
      live = false
    }
  }, [open, attempt, staged, file.path, file.untracked, revision, sessionId])
  return (
    <article className="pierre-change-file" ref={node}>
      <div className="path-line">
        <button onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '⌄' : '›'} {file.path}
        </button>
        <small>{file.untracked ? '新增' : staged ? '已暂存' : '工作树'}</small>
      </div>
      {open && (
        <>
          {file.staged && file.unstaged && (
            <div className="path-line">
              {[false, true].map((s) => (
                <button key={String(s)} aria-pressed={staged === s} onClick={() => stage(s)}>
                  {s ? '暂存区' : '工作树'}
                </button>
              ))}
            </div>
          )}
          {!result ? (
            <p role="status">正在读取…</p>
          ) : result.error ? (
            <p role="alert">
              {result.error}
              <button onClick={() => retry(attempt + 1)}>重试</button>
            </p>
          ) : result.binary ? (
            <p>二进制文件 · {result.size} 字节</p>
          ) : (
            <PierreDiff
              path={file.path}
              patch={file.untracked ? undefined : result.text}
              newText={file.untracked ? result.text : undefined}
              collapsed={false}
            />
          )}
          {result?.truncated && <p>预览已截断</p>}
        </>
      )}
    </article>
  )
}
export function ChangeStack({ files, selected, ...props }) {
  return (
    <div className="pierre-change-stack">
      {files.length ? (
        files.map((file, i) => (
          <Patch
            key={file.path}
            {...props}
            file={file}
            initial={!i}
            selected={file.path === selected?.path}
          />
        ))
      ) : (
        <div className="explorer-empty">没有匹配的变更</div>
      )}
    </div>
  )
}
