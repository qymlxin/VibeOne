import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import './resize.css'

type Options = {
  user: string
  project: string
  session?: string
  reference?: string
  mobile: boolean
  narrow: boolean
  overlay: boolean
  expanded: boolean
  details: boolean
  setExpanded: (open: boolean) => void
  setDetails: (open: boolean) => void
}
const minimum = { navigation: 200, details: 280, reference: 280 }
const labels = { navigation: '对话列表', details: '对话详情', reference: '对照阅读' }
type Pane = keyof typeof minimum
type Sizes = Partial<Record<Pane, number>>
function read(key: string) {
  const sizes: Sizes = {}
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    for (const pane of Object.keys(minimum) as Pane[]) {
      const value = saved?.[pane]
      if (
        Number.isInteger(value) &&
        value >= minimum[pane] &&
        value <= (pane === 'navigation' ? 480 : 65535)
      )
        sizes[pane] = value
    }
  } catch {
    /* Unavailable or invalid preferences use the responsive defaults. */
  }
  return { key, sizes }
}

function measure(width: number, sizes: Sizes, expanded: boolean, right: Pane, open: boolean) {
  const compact = width <= 1140
  const rail = compact ? 49 : 54
  const available = width - rail - (compact ? 42 : 46) - 400 - (right === 'reference' ? 6 : 0)
  const nav =
    sizes.navigation ??
    (compact ? 215 : Math.round(Math.min(280, Math.max(216, width * 0.24 - rail))))
  const panel =
    sizes[right] ??
    (right === 'details' ? 280 : Math.round(Math.min(520, Math.max(326, width * 0.31))))
  const left = expanded ? Math.min(nav, available - (open ? minimum[right] : 0)) : 0
  const other = open ? Math.min(panel, available - left) : 0
  return { rail, available, left, other }
}

type Drag = {
  id: number
  move: (x: number) => void
  end: (x?: number) => void
}

export function useWorkspaceResize(options: Options) {
  const { user, project, session, reference, mobile, narrow, overlay } = options
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [width, resize] = useState(() => window.innerWidth)
  const [preview, previewPane] = useState<{ pane: Pane; open: boolean }>()
  const [hidden, hide] = useState<string>()
  const key = 'vo:widths:' + JSON.stringify([user, project])
  const [memory, remember] = useState(() => read(key))
  const { sizes } = useMemo(() => (memory.key === key ? memory : read(key)), [key, memory])
  const comparison = reference && JSON.stringify([key, session, reference])
  const right = reference ? 'reference' : 'details'
  const canDock = !!session && (reference ? !overlay : !narrow)
  const open = canDock && (reference ? hidden !== comparison : options.details)
  const layout = useMemo(
    () => measure(width, sizes, !mobile && options.expanded, right, open),
    [width, sizes, mobile, options.expanded, right, open],
  )
  const { rail, available, left, other } = layout
  const expanded = mobile || (preview?.pane === 'navigation' ? preview.open : options.expanded)
  const peek =
    canDock && !reference && (preview?.pane === 'details' ? preview.open : options.details)
  const folded =
    !!reference && (preview?.pane === 'reference' ? !preview.open : hidden === comparison)

  useLayoutEffect(() => {
    // AvatarProject replaces the shell on account/project changes. Never apply
    // a zero-width notification from a retired or temporarily hidden shell.
    const shell = root.current!
    const observer = new ResizeObserver(() => {
      if (shell === root.current && shell.clientWidth) resize(shell.clientWidth)
    })
    observer.observe(shell)
    return () => observer.disconnect()
  }, [key])
  useLayoutEffect(() => {
    if (hidden !== comparison) hide(undefined)
  }, [comparison, hidden])
  useLayoutEffect(() => {
    const shell = root.current!
    shell.style.setProperty('--vo-rail-size', rail + 'px')
    shell.style.setProperty('--vo-nav-size', left + 'px')
    shell.style.setProperty('--vo-pane-size', other + 'px')
    return () => drag.current?.end()
  }, [layout, rail, left, other, key, session, reference, canDock])
  useLayoutEffect(() => {
    root.current!.toggleAttribute('data-fold-reference', folded)
  }, [folded])

  function commit(pane: Pane, show: boolean, value?: number) {
    if (show && value !== undefined && value !== sizes[pane]) {
      const next = { ...sizes, [pane]: value }
      remember({ key, sizes: next })
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        /* Keep this page usable in volatile mode. */
      }
    }
    if (pane === 'navigation') {
      if (options.expanded !== show) options.setExpanded(show)
    } else if (pane === 'details') {
      if (options.details !== show) options.setDetails(show)
    } else hide(show ? undefined : comparison)
  }

  function handle(pane: Pane) {
    const nav = pane === 'navigation'
    const sign = nav ? 1 : -1
    const min = minimum[pane]
    const size = nav ? left : other
    const fixed = nav ? other : left
    const max = Math.max(min, Math.min(nav ? 480 : 65535, available - fixed))
    const clamp = (raw: number) => Math.max(min, Math.min(max, raw))
    const describe = (value: number) => (value ? value + ' 像素' : '已收起')
    const toggle = () => commit(pane, !size)

    function begin(e: PointerEvent<HTMLDivElement>) {
      if (e.button !== 0 || !e.isPrimary || drag.current) return
      const grip = e.currentTarget,
        id = e.pointerId,
        start = e.clientX
      const shell = root.current!
      try {
        grip.setPointerCapture(id)
      } catch {
        return
      }
      e.preventDefault()
      grip.focus({ preventScroll: true })
      const listeners = new AbortController()
      const { signal } = listeners
      const raw = (x: number) => Math.min(max, Math.round(size + sign * (x - start)))
      let frame = 0,
        current = start,
        visible = !!size
      const values = (value: number) => {
        grip.setAttribute('aria-valuenow', String(value))
        grip.setAttribute('aria-valuetext', describe(value))
      }
      function draw() {
        frame = 0
        const value = raw(current)
        const show = value > min / 2
        if (show !== visible) {
          visible = show
          previewPane({ pane, open: show })
        }
        const next = show ? value : 0
        const adjacent = Math.min(fixed, available - next)
        shell.style.setProperty('--vo-nav-size', (nav ? next : adjacent) + 'px')
        shell.style.setProperty('--vo-pane-size', (nav ? adjacent : next) + 'px')
        shell.style.setProperty(
          '--vo-grip-opacity',
          String(Math.max(0, Math.min(1, (value * 2) / min - 1))),
        )
        values(next)
      }
      function end(x?: number) {
        drag.current = null
        listeners.abort()
        cancelAnimationFrame(frame)
        if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id)
        delete shell.dataset.resizing
        shell.style.removeProperty('--vo-grip-opacity')
        shell.style.setProperty('--vo-nav-size', left + 'px')
        shell.style.setProperty('--vo-pane-size', other + 'px')
        values(size)
        previewPane(undefined)
        if (x !== undefined && Math.abs(x - start) >= 3) {
          const value = raw(x)
          commit(pane, value > min / 2, clamp(value))
        }
      }
      shell.dataset.resizing = pane
      drag.current = {
        id,
        move(x) {
          current = x
          if (!frame) frame = requestAnimationFrame(draw)
        },
        end,
      }
      window.addEventListener('blur', () => end(), { signal })
      window.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            end()
          }
        },
        { capture: true, signal },
      )
    }

    return (
      <div
        role="separator"
        className="vo-splitter"
        aria-label={labels[pane]}
        aria-orientation="vertical"
        aria-controls={pane === 'details' && !peek ? undefined : 'vo-' + pane}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={size}
        aria-valuetext={describe(size)}
        tabIndex={0}
        title={labels[pane] + ' · 拖动调整宽度，双击或按 Enter 收放，Esc 取消'}
        onPointerDown={begin}
        onPointerMove={(e) => {
          if (drag.current?.id === e.pointerId) drag.current.move(e.clientX)
        }}
        onPointerUp={(e) => {
          if (drag.current?.id === e.pointerId) drag.current.end(e.clientX)
        }}
        onPointerCancel={(e) => {
          if (drag.current?.id === e.pointerId) drag.current.end()
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.id === e.pointerId) drag.current.end()
        }}
        onDoubleClick={toggle}
        onKeyDown={(e) => {
          if (drag.current || e.altKey || e.metaKey || e.ctrlKey) return
          switch (e.key) {
            case 'Enter':
            case ' ':
              toggle()
              break
            case 'Home':
              commit(pane, false)
              break
            case 'End':
              commit(pane, true, max)
              break
            case 'ArrowRight':
            case 'ArrowLeft': {
              const step = sign * (e.key === 'ArrowLeft' ? -24 : 24)
              if (size) commit(pane, true, clamp(size + step))
              else if (step > 0) commit(pane, true)
              break
            }
            default:
              return
          }
          e.preventDefault()
        }}
      />
    )
  }
  return {
    root,
    expanded,
    peek,
    folded,
    reveal: () => hide(undefined),
    left: mobile ? null : handle('navigation'),
    right: canDock ? handle(right) : null,
  }
}
