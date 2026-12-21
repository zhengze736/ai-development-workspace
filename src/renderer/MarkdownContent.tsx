import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
export default function MarkdownContent({ text }: { text: string }) {
  return (
    <div className="reply">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt || '图片'}</span>,
          h1: ({ children }) => <h2>{children}</h2>,
          h3: ({ children }) => <h2>{children}</h2>,
          h4: ({ children }) => <h2>{children}</h2>,
          h5: ({ children }) => <h2>{children}</h2>,
          h6: ({ children }) => <h2>{children}</h2>,
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
