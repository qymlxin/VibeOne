import { useState } from 'react'
import type { ReworkImpact, CompletionProof } from '../../packages/contracts/rework.ts'
import { when } from '../../apps/web/src/labels.ts'
import '../../apps/web/src/rework.css'
type Reader = (revision: number, task: string) => Promise<CompletionProof>
export function TaskProof({
  label,
  prior,
  revision,
  read,
}: {
  label: string
  prior: ReworkImpact['prior'][number]
  revision: number
  read: Reader
}) {
  const [state, set] = useState<'closed' | 'loading' | 'error' | CompletionProof>('closed')
  if (!prior.evidenceSha256) return null
  const digest = <code>SHA-256 · {prior.evidenceSha256}</code>
  if (!prior.sequence)
    return (
      <details className="rw-proof">
        <summary>原证据仅有摘要</summary>
        {digest}
      </details>
    )
  const open = state !== 'closed'
  const load = async () => {
    set('loading')
    try {
      const result = await read(revision, prior.id)
      set(result.sequence === prior.sequence ? result : 'error')
    } catch {
      set('error')
    }
  }
  return (
    <div className="rw-proof">
      <button
        type="button"
        className="link"
        aria-expanded={open}
        aria-disabled={state === 'loading'}
        onClick={() => {
          if (state === 'loading') return
          if (state === 'closed' || state === 'error') void load()
          else set('closed')
        }}
      >
        {state === 'loading'
          ? '读取原证据'
          : state === 'error'
            ? '重试原证据'
            : open
              ? '收起原证据'
              : '查看原证据'}{' '}
        #{prior.sequence}
      </button>
      <div aria-live="polite">
        {state === 'error' ? (
          <p>原证据暂不可用，请重试或核对审计记录。</p>
        ) : (
          typeof state !== 'string' && (
            <>
              <p>
                {state.actor.name} · {when(state.at)} · {label}
              </p>
              <p className="rw-text">{state.evidence}</p>
            </>
          )
        )}
        {open && state !== 'loading' && digest}
      </div>
    </div>
  )
}
