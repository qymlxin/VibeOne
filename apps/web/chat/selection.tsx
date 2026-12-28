import { useEffect, useRef, useState } from 'react'
import { hasHidden } from './visible-text.ts'

export function confirmable(text: string) {
  return !!text.trim() && !hasHidden(text)
}

export function PassageReview({
  text,
  edit,
  busy,
}: {
  text: string
  edit: (s: string) => void
  busy: boolean
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [selected, select] = useState(false)
  useEffect(() => {
    // React's synthetic select may miss native range changes such as mobile selection handles.
    const input = field.current!
    const sync = () => select(input.selectionStart !== input.selectionEnd)
    input.addEventListener('selectionchange', sync)
    input.addEventListener('select', sync)
    return () => {
      input.removeEventListener('selectionchange', sync)
      input.removeEventListener('select', sync)
    }
  }, [])
  function replace(value: string) {
    edit(value)
    select(false)
    requestAnimationFrame(() => {
      const editor = field.current
      if (!editor) return
      editor.focus()
      editor.setSelectionRange(editor.value.length, editor.value.length)
    })
  }
  function crop() {
    const current = field.current
    if (
      !current ||
      busy ||
      current.selectionStart === current.selectionEnd ||
      current.value !== text.replace(/\r\n?/g, '\n')
    )
      return
    replace(current.value.slice(current.selectionStart, current.selectionEnd))
  }
  return (
    <>
      <small>请先删除敏感信息。执行命令时，只把下方正文和项目 ID 交给所选插件。</small>
      <textarea
        ref={field}
        rows={6}
        value={text}
        aria-label="核对选段"
        disabled={busy}
        onChange={(e) => {
          select(false)
          edit(e.target.value)
        }}
        onSelect={(e) => select(e.currentTarget.selectionStart !== e.currentTarget.selectionEnd)}
      />
      <div className="row wrap between">
        <small role="status" title="按 UTF-16 单元计数">
          {text.length.toLocaleString('zh-CN')} 字符
        </small>
        <div className="row wrap">
          <button
            disabled={busy || !selected}
            onMouseDown={(e) => e.preventDefault()}
            onClick={crop}
          >
            只保留选中部分
          </button>
          <button disabled={busy || !text} onClick={() => replace('')}>
            清空选段
          </button>
        </div>
      </div>
      {hasHidden(text) && (
        <small className="danger" role="alert">
          含隐藏控制字符，请删去相关文字或清空后重填。
        </small>
      )}
    </>
  )
}
