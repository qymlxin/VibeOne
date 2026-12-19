import type { Engine } from './model.ts'
export interface Capacity {
  engines: Engine[]
  readOnly: boolean
  day: string
  dailyStarts?: number
  started: number
  reserved: number
}

export function remaining(data: Capacity) {
  return data.dailyStarts === undefined
    ? undefined
    : Math.max(0, data.dailyStarts - data.started - data.reserved)
}
export function policyBlock(data: Capacity | undefined, count: number, writes: boolean) {
  if (!data) return ''
  if (data.readOnly && writes) return '项目只允许只读协作，请选择只读角色。'
  const left = remaining(data)
  if (left !== undefined && count > left)
    return '本次需要 ' + count + ' 次，当前仅剩 ' + left + ' 次。请等待预留释放或 UTC 次日再试。'
  return ''
}
