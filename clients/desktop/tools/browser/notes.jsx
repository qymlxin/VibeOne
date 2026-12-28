import React, { useState } from 'react'
import { MessageSquare, Trash2 } from 'lucide-react'
import './notes.css'

// Tab-local annotations. Only the origin and a navigation number survive
// alongside the user's own text. Never inspect a preview's page or storage.
export default function Notes({ meta }) {
  const [expanded, toggle] = useState(false)
  const [entries, edit] = useState([])
  const [draft, type] = useState('')
  const label = meta?.origin ? '第 ' + meta.page + ' 页 · ' + meta.origin : ''
  const canSave = !!label && !!draft.trim() && entries.length < 50
  function save(event) {
    event.preventDefault()
    if (!canSave) return
    edit([{ id: crypto.randomUUID(), label, text: draft.trim() }, ...entries])
    type('')
  }
  return (
    <section className="web-notes" aria-label="本页批注">
      <header>
        <button aria-label="网页批注" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          <MessageSquare />
          批注 {entries.length || ''}
        </button>
        <small>仅在此标签内保留</small>
      </header>
      {expanded && (
        <>
          <form onSubmit={save}>
            <small>{label || '请先加载网页'}</small>
            <div>
              <input
                aria-label="批注内容"
                placeholder="标注位置和建议…"
                value={draft}
                maxLength={1000}
                onChange={(e) => type(e.target.value)}
              />
              <button disabled={!canSave}>添加批注</button>
            </div>
            {entries.length >= 50 && <small role="status">已达 50 条，请先移除旧批注</small>}
          </form>
          {entries.map((entry, index) => (
            <article key={entry.id}>
              <div>
                <small>{entry.label}</small>
                <span>{entry.text}</span>
              </div>
              <button
                aria-label={'移除批注 ' + (index + 1)}
                onClick={() => edit(entries.filter((row) => row.id !== entry.id))}
              >
                <Trash2 />
              </button>
            </article>
          ))}
        </>
      )}
    </section>
  )
}
