import { useEffect, useId, useState } from 'react'
import type { ExtraProps } from 'react-markdown'
import { ChevronDown, ChevronRight, Copy, WrapText } from 'lucide-react'
import { hasHidden, visibleText } from './visible-text.ts'
import './code-block.css'

function patch(text: string, lang: string) {
  if (lang !== 'diff' && lang !== 'patch') return text
  const rows = text.split('\n')
  // Avoid one DOM node per line for arbitrarily long pasted patches.
  if (rows.length > 600) return text
  return rows.map((line, i) => {
    const tone = line.startsWith('@@')
      ? 'context'
      : line[0] === '+'
        ? 'addition'
        : line[0] === '-'
          ? 'removal'
          : undefined
    return (
      <span key={i} className={tone}>
        {i > 0 && '\n'}
        {line}
      </span>
    )
  })
}

function blockData(node: ExtraProps['node']) {
  const code = node?.children[0]
  if (code?.type !== 'element' || code.tagName !== 'code') return
  const text = code.children[0]
  if (text && text.type !== 'text') return
  const classes = code.properties.className
  const language = Array.isArray(classes) ? classes[0] : ''
  const lang =
    typeof language === 'string' && /^language-[a-zA-Z0-9_+#.-]{1,24}$/.test(language)
      ? language.slice(9).toLowerCase()
      : ''
  return { text: (text?.value ?? '').replace(/\n$/, ''), lang }
}

export function CodeBlock({ node, children }: ExtraProps & { children?: React.ReactNode }) {
  const data = blockData(node)
  const id = useId()
  const [open, show] = useState(true)
  const [wrap, setWrap] = useState(false)
  const [receipt, confirm] = useState<{ text: string; ok: boolean }>()
  useEffect(() => {
    if (!receipt) return
    const timer = setTimeout(() => confirm(undefined), 3000)
    return () => clearTimeout(timer)
  }, [receipt])
  if (!data) return <pre>{children}</pre>
  const { lang, text } = data
  const unsafe = hasHidden(text)
  async function copy() {
    if (!text || unsafe) return
    try {
      await navigator.clipboard.writeText(text)
      confirm({ text, ok: true })
    } catch {
      confirm({ text, ok: false })
    }
  }
  return (
    <div className="answer-code">
      <div className="code-actions">
        <button
          aria-expanded={open}
          aria-controls={id}
          onClick={() => show(!open)}
          aria-label={open ? '收起代码' : '展开代码'}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
          <bdi>{lang || '代码'}</bdi>
        </button>
        <small>{text ? text.split('\n').length : 0} 行</small>
        <button
          disabled={!open}
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
          title="自动换行"
          aria-label="代码自动换行"
        >
          <WrapText />
        </button>
        <button onClick={() => void copy()} disabled={!text || unsafe} aria-label="复制代码">
          <Copy />
          复制
        </button>
      </div>
      {unsafe && <small className="code-status">隐藏控制字符已标明，已禁用直接复制。</small>}
      {receipt?.text === text && (
        <small className="code-status" role="status">
          {receipt.ok ? '代码已复制' : '无法复制，请手动选择代码。'}
        </small>
      )}
      <pre id={id} hidden={!open} tabIndex={0} className={wrap ? 'soft-wrap' : ''}>
        <code>{patch(unsafe ? visibleText(text) : text, lang)}</code>
      </pre>
    </div>
  )
}
