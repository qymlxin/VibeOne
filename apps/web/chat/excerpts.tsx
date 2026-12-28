import { quote } from './handoff.tsx'
import { bytes, type Turn } from './host.ts'
import './excerpts.css'

type Passage = { label: string; text: string }
export type Excerpt = {
  id: string
  seq: number
  options: Passage[]
  selected: number[]
  inserted?: boolean
}

// Freeze the visible candidates before the next poll can replace a page.
export function excerpt(id: string, seq: number, answer: boolean, turns: Turn[]): Excerpt {
  const options: Passage[] = []
  for (const turn of turns.filter((t) => t.status === 'succeeded' && t.seq <= seq).slice(-40)) {
    if ((turn.seq < seq || answer) && turn.text.trim())
      options.push({ label: '第 ' + turn.seq + ' 轮 · 提问', text: turn.text })
    if (turn.seq < seq && turn.answer.trim())
      options.push({ label: '第 ' + turn.seq + ' 轮 · 回答', text: turn.answer })
  }
  return { id, seq, options, selected: [] }
}

export function Excerpts({
  source,
  change,
  busy,
  text,
  insert,
}: {
  source: Excerpt
  change: (next: Excerpt) => void
  busy: boolean
  text: string
  insert: (value: string) => void
}) {
  if (source.inserted) return <small role="status">已按时间顺序插入，请核对引用。</small>
  if (!source.options.length) return <small>当前已加载的记录里没有更早的完整轮次。</small>
  const chosen = source.selected
  const next =
    source.options
      .filter((_, i) => chosen.includes(i))
      .map((p) => quote(p.text))
      .join('') + text
  const size = bytes(next)
  const invalid = size > 32000 || next.includes('\0')
  return (
    <details className="excerpt-picker">
      <summary>选择更多轮次{chosen.length ? ' · 待插入 ' + chosen.length + ' 段' : ''}</summary>
      <div>
        {source.options.map((p, i) => {
          const checked = chosen.includes(i)
          return (
            <label key={p.label}>
              <input
                type="checkbox"
                checked={checked}
                aria-label={p.label}
                disabled={busy || (!checked && chosen.length >= 8)}
                onChange={() =>
                  change({
                    ...source,
                    selected: checked ? chosen.filter((c) => c !== i) : [...chosen, i],
                  })
                }
              />
              <span>
                <small>{p.label}</small>
                <span>{p.text.length > 560 ? p.text.slice(0, 560) + '…' : p.text}</span>
              </span>
            </label>
          )
        })}
      </div>
      <footer>
        <small role="status" className={invalid ? 'danger' : ''}>
          {chosen.length} / 8 段 · 合计 {size} 字节{invalid ? ' · 请减少内容' : ''}
        </small>
        <button
          type="button"
          disabled={busy || invalid || !chosen.length}
          onClick={() => {
            insert(next)
            change({ ...source, inserted: true, selected: [], options: [] })
          }}
        >
          插入到开头
        </button>
      </footer>
    </details>
  )
}
