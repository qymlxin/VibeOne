import { useEffect, useState, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import light from '../../../assets/brand/vibeone-stacked-mark.svg'
import dark from '../../../assets/brand/vibeone-stacked-mark-dark.svg'
import type { Command } from './host.ts'

export type Apply = (command: Command, after?: (id: string) => void) => Promise<void>
export function Brand() {
  return (
    <span className="brand">
      <img alt="" className="day" src={light} />
      <img alt="" className="night" src={dark} />
      <span>
        Vibe<b>One</b>
      </span>
    </span>
  )
}
export function usePref(key: string, fallback: string) {
  const [value, set] = useState(() => {
    try {
      return localStorage.getItem('vo:' + key) ?? fallback
    } catch {
      return fallback
    }
  })
  function update(next: string) {
    set(next)
    try {
      localStorage.setItem('vo:' + key, next)
    } catch {
      /* volatile mode */
    }
  }
  return [value, update] as const
}
export function useNarrow(width: number) {
  const query = '(max-width: ' + width + 'px)'
  const [narrow, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const update = () => set(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return narrow
}
export function Sheet({
  title,
  close,
  children,
  side = false,
  focusOnOpen,
  focusAfter,
  error,
  busy = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  side?: boolean
  focusOnOpen?: (content: HTMLElement) => boolean
  focusAfter?: () => boolean
  error?: string
  busy?: boolean
}) {
  const [trigger] = useState(() => document.activeElement)
  return (
    <Dialog.Root
      open
      onOpenChange={(o) => {
        if (!o && !busy) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          className={'sheet' + (side ? ' drawer' : '')}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            const content = e.target as HTMLElement
            if (focusOnOpen?.(content)) {
              e.preventDefault()
              return
            }
            const first = content.querySelector<HTMLElement>('[data-initial-focus]')
            if (first) {
              e.preventDefault()
              first.focus()
            }
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // Radix defers restoration until after the sheet unmounts. The
            // user may already be typing, or another sheet may have opened.
            const current = document.activeElement
            if (current && current !== document.body && current !== document.documentElement) return
            if (focusAfter?.()) return
            if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
          }}
        >
          <div className="row between">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close disabled={busy} aria-label="关闭" className="icon">
              <X />
            </Dialog.Close>
          </div>
          {children}
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function date(ts: number, short = false) {
  return new Date(ts).toLocaleString('zh-CN', {
    ...(short ? {} : { month: 'short', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
