import { useEffect, useRef } from 'react'
export function useFormFocus(error: string) {
  const fields = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = fields.current
    if (!box) return
    function reveal() {
      const node = document.activeElement
      if (!box || !(node instanceof HTMLElement) || !box.contains(node) || node === box) return
      const frame = box.getBoundingClientRect()
      const control = node.getBoundingClientRect()
      if (control.height > frame.height - 10) return
      if (control.top < frame.top + 4) box.scrollTop += Math.floor(control.top - frame.top - 5)
      else if (control.bottom > frame.bottom - 4)
        box.scrollTop += Math.ceil(control.bottom - frame.bottom + 5)
    }
    const resize = new ResizeObserver(reveal)
    resize.observe(box)
    box.addEventListener('focusin', reveal)
    return () => {
      resize.disconnect()
      box.removeEventListener('focusin', reveal)
    }
  }, [])
  useEffect(() => {
    if (error) fields.current?.querySelector<HTMLElement>('[data-submit-error]')?.focus()
  }, [error])
  return fields
}
