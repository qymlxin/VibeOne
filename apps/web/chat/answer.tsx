import { memo, useState } from 'react'
import { CodeXml, Text } from 'lucide-react'
import { visibleText, hasHidden } from './visible-text.ts'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './code-block.tsx'
const plugins = [remarkGfm]
export default memo(function Answer({ text }: { text: string }) {
  const [raw, setRaw] = useState(false)
  const hidden = hasHidden(text)
  return (
    <div className="markdown">
      {raw ? (
        <>
          {hidden && <small>下方以 Unicode 编号标注隐藏控制字符。</small>}
          <pre className="message-source" tabIndex={0} aria-label="回答原文">
            {hidden ? visibleText(text) : text}
          </pre>
        </>
      ) : (
        <Markdown
          remarkPlugins={plugins}
          skipHtml
          components={{
            pre: CodeBlock,
            img: ({ alt }) => <span>[图片 · {alt}]</span>,
            a: ({ children, href }) => (
              <span title={href}>
                {children}
                {href && (
                  <>
                    {' '}
                    <code>{href}</code>
                  </>
                )}
              </span>
            ),
          }}
        >
          {text}
        </Markdown>
      )}
      {(raw || hidden || /[\n\x60~*#_<>[\]|]/.test(text)) && (
        <button
          className="message-format"
          onClick={(event) => {
            const target = event.currentTarget
            setRaw(!raw)
            requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest' }))
          }}
        >
          {raw ? <Text /> : <CodeXml />}
          {raw ? '返回排版' : '查看原文'}
        </button>
      )}
    </div>
  )
})
