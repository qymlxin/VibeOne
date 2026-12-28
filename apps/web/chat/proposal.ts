import { bytes, type Agent } from './host.ts'

const fence = '\x60\x60\x60'
const marker = fence + 'vibeone-handoff'

// Visible, editable composer text. No roster data is attached implicitly.
export function handoffRequest(peers: Agent[]) {
  const roster = peers.map(({ id, name }) => ({ id, name }))
  return [
    '请先直接回答。确有必要时，可建议以下一位成员接手，使用其准确 ID。',
    JSON.stringify(roster),
    '只在回答末尾给出一条转交建议，格式如下。',
    marker,
    '{"to":"成员ID","message":"具体任务和验收条件"}',
    fence,
    '',
  ].join('\n')
}

// JSON.parse accepts duplicate names. After JSON validation, count all field
// separators outside strings so that even escaped duplicate keys fail closed.
function fields(json: string) {
  let count = 0,
    quoted = false
  for (let i = 0; i < json.length; i++) {
    const c = json[i]
    if (quoted && c === '\\') i++
    else if (c === '"') quoted = !quoted
    else if (!quoted && c === ':') count++
  }
  return count
}

export function proposal(answer: string, from: string, recipients: Agent[]) {
  const lines = answer.trimEnd().replaceAll('\r\n', '\n').split('\n')
  if (lines.at(-1) !== fence) return
  const start = lines.indexOf(marker)
  if (start < 0 || start !== lines.lastIndexOf(marker)) return
  const json = lines.slice(start + 1, -1).join('\n')
  if (json.length > 50000 || json.includes(fence)) return
  try {
    const value: unknown = JSON.parse(json)
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      fields(json) !== 2 ||
      !Object.hasOwn(value, 'to') ||
      !Object.hasOwn(value, 'message')
    )
      return
    const { to, message } = value as Record<string, unknown>
    if (
      typeof to !== 'string' ||
      to === from ||
      typeof message !== 'string' ||
      !message.trim() ||
      bytes(message) > 8000 ||
      /[\p{Cf}\p{Cs}]|[^\P{Cc}\t\n\r]/u.test(message)
    )
      return
    const target = recipients.find((a) => a.id === to)
    if (target) return { target, message }
  } catch {
    // An ordinary quote is always available for malformed suggestions.
  }
}
