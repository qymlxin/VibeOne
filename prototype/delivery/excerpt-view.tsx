import { useRef, useState } from 'react'
import { Scissors } from 'lucide-react'
import type { Original } from '../../apps/web/src/draft-review.tsx'
import { whole, isWhole, excerpt, excerptLimit, type Span } from './excerpt-text.ts'
import './excerpt-view.css'

type Copy = Original & { version: number }
type Copies = {
  entries: Copy[]
  ranges: Span[][]
  messages: string[]
}
export type Choices = Map<string, Span[]>
export function choiceKey(entry: Pick<Copy, 'id' | 'version'>) {
  return entry.id + '@' + entry.version
}
export function prepareCopies(entries: Copy[], choices: Choices) {
  const ranges = entries.map((e) => choices.get(choiceKey(e)) ?? whole(e.text))
  const messages = entries.map((e, i) => excerpt(e.text, ranges[i]!) ?? '')
  const shortened = entries.some((e, i) => !isWhole(e.text, ranges[i]!))
  const invalid =
    messages.some((m) => !m || m.length > 24000) || JSON.stringify(messages).length > 32000
  return { entries, ranges, messages, invalid, shortened }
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

type Editor = {
  active?: number
  change: (index: number | undefined) => void
  revise: (key: string, ranges: Span[]) => void
  locked: boolean
}
function Picker({
  entry,
  index,
  ranges,
  change,
}: {
  entry: Copy
  index: number
  ranges: Span[]
  change: (ranges: Span[]) => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [error, report] = useState('')
  function apply(keep: boolean) {
    const el = input.current!
    const start = originalOffset(entry.text, el.selectionStart)
    const end = originalOffset(entry.text, el.selectionEnd)
    const next = ranges
      .flatMap((r) =>
        keep
          ? [{ start: Math.max(start, r.start), end: Math.min(end, r.end) }]
          : [
              { start: r.start, end: Math.min(start, r.end) },
              { start: Math.max(end, r.start), end: r.end },
            ],
      )
      .filter((r) => r.start < r.end)
    const value = excerpt(entry.text, next)
    if (start === end) report('请先在本地原文中选中文字。')
    else if (next.length > excerptLimit) report('每条最多保留 20 个片段，请缩小范围。')
    else if (!value) report('请保留有效文字。整条不发送可回到「已选」移除。')
    else if (JSON.stringify(next) === JSON.stringify(ranges))
      report('发送副本没有变化，请重新选择。')
    else {
      report('')
      change(next)
    }
    el.focus()
  }
  return (
    <div className="ex-editor">
      <label>
        本地原文 · 第 {index} 条
        <textarea
          readOnly
          autoFocus
          spellCheck={false}
          rows={3}
          ref={input}
          dir="auto"
          value={entry.text}
          aria-describedby="ex-help"
        />
      </label>
      <small id="ex-help">拖动选中文字，或按住 Shift 再按方向键。</small>
      <div className="ex-tools">
        <button className="outline small" type="button" onClick={() => apply(true)}>
          仅保留选区
        </button>
        <button className="outline small" type="button" onClick={() => apply(false)}>
          排除选区
        </button>
        <button
          className="link"
          type="button"
          onClick={() => {
            report('')
            change(whole(entry.text))
            input.current?.focus()
          }}
        >
          恢复全文
        </button>
      </div>
      {error && (
        <p className="ex-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function CopyList({ entries, ranges, messages, editor }: { editor?: Editor } & Copies) {
  const launch = useRef<(HTMLButtonElement | null)[]>([])
  return (
    <ol className="original-list ex-list">
      {entries.map((entry, i) => {
        const active = editor?.active === i
        const clipped = !isWhole(entry.text, ranges[i]!)
        return (
          <li key={entry.id} className="original-row">
            <span className="original-index">{i + 1}</span>
            <div>
              <div className="original-label">
                <strong>
                  {entry.channel} · {entry.author}
                </strong>
                <span>{entry.when}</span>
              </div>
              <small>{entry.origin}</small>
              {editor && active && (
                <Picker
                  entry={entry}
                  index={i + 1}
                  ranges={ranges[i]!}
                  change={(next) => editor.revise(choiceKey(entry), next)}
                />
              )}
              <div className="ex-label">
                <span aria-live="polite">
                  {clipped ? '发送副本 · ' + ranges[i]!.length + ' 个片段' : '发送全文'}
                </span>
                {editor && !active && (
                  <button
                    className="link"
                    type="button"
                    disabled={editor.locked || editor.active !== undefined}
                    aria-label={'选择片段 · 第 ' + (i + 1) + ' 条'}
                    ref={(node) => {
                      launch.current[i] = node
                    }}
                    onClick={() => editor.change(i)}
                  >
                    <Scissors size={13} />
                    选择片段
                  </button>
                )}
              </div>
              <p
                dir="auto"
                className="ex-copy"
                tabIndex={0}
                aria-live={active ? 'polite' : undefined}
              >
                {messages[i]}
              </p>
              {editor && active && (
                <div className="ex-done">
                  <button
                    type="button"
                    className="outline small"
                    onClick={() => {
                      editor.change(undefined)
                      requestAnimationFrame(() => launch.current[i]?.focus())
                    }}
                  >
                    完成
                  </button>
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function ExcerptConsent({
  service,
  copies,
  changed,
  checked,
  accept,
  editor,
}: {
  service: string
  copies: ReturnType<typeof prepareCopies>
  changed: boolean
  checked: boolean
  accept: (value: boolean) => void
  editor: Editor
}) {
  return (
    <>
      <section className="draft-recipient ex-target">
        <span>整理服务</span>
        <strong>{service}</strong>
        <p>
          仅发送以下 {copies.entries.length}{' '}
          条正文，调用可能产生费用。可逐条选择片段。本地原文和项目可见范围保持不变。
        </p>
      </section>
      {changed ? (
        <p role="alert" className="error">
          整理服务已变更，请关闭后重新核对。
        </p>
      ) : copies.invalid ? (
        <p role="alert" className="error">
          请缩短发送副本。单条最多 24000 字符，合计含分隔符最多 32000 字符。
        </p>
      ) : null}
      <CopyList {...copies} editor={editor} />
      <label className="draft-consent">
        <input
          type="checkbox"
          checked={checked}
          disabled={changed || copies.invalid || editor.locked || editor.active !== undefined}
          onChange={(event) => accept(event.target.checked)}
        />
        <span>我已核对接收方和正文，允许发送本次请求。</span>
      </label>
    </>
  )
}
