export type Section = 'text' | 'screens' | 'plan'
export type ChangeState = 'changed' | 'same' | 'added' | 'removed'
export type Fragment = readonly [string, string, string]
export type ChangedField = { label: string; before?: Fragment; after?: Fragment }
export type Difference = {
  key: string
  label: string
  group: Section
  state: ChangeState
  fields: ChangedField[]
}
export type RevisionOption = {
  revision: number
  submitted: boolean
  author: string
  at: string
  returned?: string
}
export type DifferenceSet = { plan: boolean; rows: Difference[] }
