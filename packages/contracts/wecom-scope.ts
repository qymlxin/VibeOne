import { z } from 'zod'
import type { Inputs } from './catalog.ts'

export const wecomId = z.string().regex(/^[A-Za-z0-9._@-]{1,100}$/)
const pair = z.strictObject({ chatId: wecomId, userId: wecomId })
export const wecomScope = z
  .strictObject({
    corpId: wecomId,
    botId: wecomId,
    groups: z.array(pair).max(100).default([]),
    directUsers: z.array(wecomId).max(100).default([]),
    allowMissingCorp: z.boolean().default(false),
    allowMissingTime: z.boolean().default(false),
  })
  .refine((scope) => {
    const groups = new Set(
      scope.groups.map(({ chatId, userId }) => JSON.stringify([chatId, userId])),
    )
    return (
      scope.corpId !== scope.botId &&
      groups.size + scope.directUsers.length > 0 &&
      groups.size === scope.groups.length &&
      new Set(scope.directUsers).size === scope.directUsers.length &&
      scope.groups.every(({ userId }) => userId !== scope.botId) &&
      !scope.directUsers.includes(scope.botId)
    )
  })

const entries = (raw = '') =>
  raw
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
export function wecomFields(v: Inputs) {
  const groups = entries(v.groups).map((line) => {
    const parts = line.split(/ +/)
    if (parts.length !== 2) throw Error('每行填写一个群 ID 和一个发言人 ID，用空格隔开。')
    return { chatId: parts[0], userId: parts[1] }
  })
  const directUsers = entries(v.directUsers)
  if (!groups.length && !directUsers.length)
    throw Error('请至少授权一对群聊与发言人，或一名私聊用户。')
  const checked = wecomScope.safeParse({
    corpId: v.corpId,
    botId: v.botId,
    groups,
    directUsers,
    allowMissingCorp: v.allowMissingCorp === 'yes',
    allowMissingTime: v.allowMissingTime === 'yes',
  })
  if (!checked.success)
    throw Error('请核对企业、机器人与授权编号。不得重复、使用通配符或授权机器人自身。')
  return checked.data
}
