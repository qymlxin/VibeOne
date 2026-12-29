import { useCallback } from 'react'

export function useVisibleTab(selected: string | number) {
  return useCallback(
    (row: HTMLDivElement | null) => {
      if (!row) return
      const current = row.querySelector<HTMLButtonElement>('.selected')
      function reveal(button: Element | null) {
        if (!button || !row || !row.clientWidth || row.clientWidth >= row.scrollWidth) return
        const outer = row.getBoundingClientRect()
        const tab = button.getBoundingClientRect()
        if (tab.left < outer.left || tab.right > outer.right)
          row.scrollLeft += (tab.left + tab.right - outer.left - outer.right) / 2
      }
      reveal(current)
      const adjust = () =>
        reveal(row.contains(document.activeElement) ? document.activeElement : current)
      const observer = new ResizeObserver(adjust)
      observer.observe(row)
      for (const tab of row.children) observer.observe(tab)
      row.addEventListener('focusin', adjust)
      return () => {
        observer.disconnect()
        row.removeEventListener('focusin', adjust)
      }
    },
    [selected],
  )
}
