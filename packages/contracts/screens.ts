export type ScreenSpec = {
  title: string
  caption: string
  kind: 'list' | 'form' | 'summary'
  fields: { label: string; value: string }[]
  action: string
  empty: string
  error: string
}
export const widths = [720, 320] as const
export const modes = ['ready', 'loading', 'empty', 'error'] as const
export type Viewport = (typeof widths)[number]
export type Mode = (typeof modes)[number]
export type LayoutIssue = { index: number; width: Viewport; mode: Mode }
export type LayoutReport = {
  checked: number
  issues: LayoutIssue[]
  navigated: boolean
  retried: boolean
}

export const numberOfChecks = (pages: number) => pages * widths.length * modes.length
export function completeWalkthrough(pages: number, report?: LayoutReport) {
  return (
    !!report &&
    pages > 0 &&
    report.checked === numberOfChecks(pages) &&
    !report.issues.length &&
    report.navigated &&
    report.retried
  )
}
