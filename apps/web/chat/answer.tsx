import { memo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './code-block.tsx'
const plugins = [remarkGfm]
export default memo(function Answer({ text }: { text: string }) {
  return (
    <div className="markdown">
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
    </div>
  )
})
