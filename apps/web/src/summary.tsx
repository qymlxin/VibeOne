import Markdown from 'react-markdown'
import gfm from 'remark-gfm'

// Agent output is untrusted. Preserve text and tables without loading remote media or rendering raw HTML.
export default function Summary({ text }: { text: string }) {
  return (
    <div className="summary">
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt}</span>,
          h1: ({ children }) => <h3>{children}</h3>,
          h2: ({ children }) => <h3>{children}</h3>,
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
