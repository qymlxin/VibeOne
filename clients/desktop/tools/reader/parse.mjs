import { marked } from 'marked'
import { parse } from 'parse5'

// Build a new text-only view model. No parsed tag, URL or attribute is ever
// handed directly to a DOM parser or used as React props.
const structure = new Set(
  (
    'h1 h2 h3 h4 h5 h6 p ul ol li blockquote em strong b i s del code pre br hr ' +
    'table thead tbody tfoot th tr td caption kbd div span sub sup mark small'
  ).split(' '),
)
const discard = new Set(
  (
    'script style template head base link meta noscript frame iframe form object embed applet ' +
    'audio video select button textarea canvas picture source track title'
  ).split(' '),
)
const htmlNamespace = 'http://www.w3.org/1999/xhtml'

function sibling(path, href) {
  if (!href || href.length > 1024) return
  let decoded
  try {
    decoded = decodeURIComponent(href)
  } catch {
    return
  }
  const relative = decoded.replace(/^\.\//, '')
  if (
    /[\\?#:\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(relative) ||
    !/\.(md|mdx|markdown|html?|svg)$/i.test(relative) ||
    relative.split('/').some((part) => !part || part.startsWith('.') || part.trim() !== part)
  )
    return
  const target = path.slice(0, path.lastIndexOf('/') + 1) + relative
  if (target !== path && target.length <= 1024) return target
}

function diagram(text) {
  // Only image-mode SVG is displayed. No document frames or DOM insertion.
  if (
    !/<svg(?:\s|>)/i.test(text) ||
    /<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet|<\s*(?:[\w.-]+:)?(?:script|foreignObject|iframe|image|use|filter|feImage|object|embed|audio|video)\b|\son[a-z]+\s*=|data:|@import/i.test(
      text,
    )
  )
    throw Error('diagram')
  return { kind: 'SVG' }
}

export function readDocument(path, text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 256 * 1024)
    throw Error('size')
  if (!text.trim()) return { kind: 'empty' }
  if (/\.svg$/i.test(path)) return diagram(text)
  const html = /\.html?$/i.test(path)
  if (!html && !/\.(md|markdown|mdx)$/i.test(path)) throw Error('format')
  const source = html ? text : marked.parse(text, { async: false, gfm: true })
  if (source.length > 1024 * 1024) throw Error('size')
  const document = parse(source)
  const page = document.childNodes.find((n) => n.tagName === 'html')
  const body = page?.childNodes.find((n) => n.tagName === 'body')
  let remaining = 5000
  function project(node, depth = 0, linked = false) {
    if (--remaining < 0 || depth > 40) throw Error('complex')
    if (node.nodeName === '#text') return [node.value]
    const tag = node.tagName
    if (!tag || node.namespaceURI !== htmlNamespace || discard.has(tag)) return []
    const attr = (name) => node.attrs.find((a) => a.name === name)?.value
    if (attr('hidden') !== undefined) return []
    if (tag === 'img') return [attr('alt') ? '〔图片 · ' + attr('alt') + '〕' : '〔图片〕']
    if (tag === 'input')
      return attr('type') === 'checkbox' ? [attr('checked') === undefined ? '☐ ' : '☑ '] : []
    const target = tag === 'a' && !linked && sibling(path, attr('href'))
    const children = node.childNodes.flatMap((n) =>
      project(n, depth + 1, linked || !!target || tag === 'pre'),
    )
    if (target) return [{ tag: 'local', target, children }]
    if (!structure.has(tag)) return children
    const cells = ['table', 'thead', 'tbody', 'tr', 'tfoot'].includes(tag)
    return [
      {
        tag,
        children: cells ? children.filter((c) => typeof c !== 'string' || c.trim()) : children,
      },
    ]
  }
  return { kind: html ? 'HTML' : 'Markdown', content: project(body) }
}
