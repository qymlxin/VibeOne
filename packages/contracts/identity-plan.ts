import { z } from 'zod'
export const actions = ['connect', 'bind', 'restore', 'rotate'] as const
export type IdentityAction = (typeof actions)[number]
export const actionName: Record<IdentityAction, string> = {
  connect: '首次接入',
  bind: '追加绑定',
  restore: '恢复个人密钥',
  rotate: '轮换客户端密钥',
}
const base = { format: z.literal(1), project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/) }
const accounts = z
  .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/))
  .min(1)
  .max(200)
  .refine((values) => new Set(values).size === values.length)
const plain = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .refine((v) => v.trim() === v)
const https = plain(2048).refine((value) => {
  try {
    const u = new URL(value)
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !/[?#\\\s]/.test(value) &&
      value.startsWith('https://') &&
      (value === u.href || value === u.origin)
    )
  } catch {
    return false
  }
})
export const identityPlan = z.discriminatedUnion('action', [
  z.strictObject({
    ...base,
    action: z.literal('connect'),
    accounts,
    origin: https.refine((v) => URL.canParse(v) && new URL(v).origin === v),
    issuer: https.refine((v) => !v.includes('/.well-known/')),
    name: plain(48),
    clientId: plain(512),
    method: z.enum(['client_secret_basic', 'client_secret_post']),
  }),
  z.strictObject({ ...base, action: z.literal('bind'), accounts }),
  z.strictObject({ ...base, action: z.literal('restore'), accounts }),
  z.strictObject({ ...base, action: z.literal('rotate') }),
])
export type IdentityPlan = z.infer<typeof identityPlan>
