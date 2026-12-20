export type Span = { start: number; end: number }
export const excerptLimit = 20
export function whole(text: string): Span[] {
  return [{ start: 0, end: text.length }]
}
export function isWhole(text: string, ranges: Span[]) {
  return ranges.length === 1 && ranges[0]!.start === 0 && ranges[0]!.end === text.length
}

function boundary(text: string, n: number) {
  return (
    Number.isInteger(n) &&
    n >= 0 &&
    n <= text.length &&
    !(text[n - 1] === '\r' && text[n] === '\n') &&
    !(
      text.charCodeAt(n - 1) >= 0xd800 &&
      text.charCodeAt(n - 1) <= 0xdbff &&
      text.charCodeAt(n) >= 0xdc00 &&
      text.charCodeAt(n) <= 0xdfff
    )
  )
}

// Offsets are in the unchanged original. Never fall back to full text for a bad range.
export function excerpt(text: string, ranges: Span[]) {
  if (!ranges.length || ranges.length > excerptLimit) return
  const marker = '〔已省略〕'
  let previous = -1,
    value = '',
    visible = false
  for (const { start, end } of ranges) {
    if (!boundary(text, start) || !boundary(text, end) || start >= end || start <= previous) return
    const part = text.slice(start, end)
    if (part.trim()) visible = true
    if (start) value += marker
    value += part
    previous = end
  }
  if (!visible) return
  return previous < text.length ? value + marker : value
}

// A textarea normalizes CRLF and lone CR to LF. Map its UTF-16 offsets to the source.
export function originalOffset(text: string, n: number) {
  let offset = 0
  for (let i = 0; i < n; i++) {
    if (text[offset] === '\r' && text[offset + 1] === '\n') offset++
    offset++
  }
  return offset
}

// Restrict the existing selection without reintroducing any previously excluded text.
export function restrict(ranges: Span[], { start, end }: Span, keep: boolean) {
  return ranges
    .flatMap((r) =>
      keep
        ? [{ start: Math.max(start, r.start), end: Math.min(end, r.end) }]
        : [
            { start: r.start, end: Math.min(start, r.end) },
            { start: Math.max(end, r.start), end: r.end },
          ],
    )
    .filter((r) => r.start < r.end)
}
