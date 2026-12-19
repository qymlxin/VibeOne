import { z } from 'zod'
import type { Member } from './model.ts'

export const sharedRoles = ['product', 'developer', 'reviewer', 'operator', 'viewer'] as const
const roles = z
  .array(z.enum(sharedRoles))
  .min(1)
  .max(sharedRoles.length)
  .refine((a) => new Set(a).size === a.length)
const current = { id: z.string().regex(/^tm-[a-f0-9-]{36}$/), version: z.int().positive() }
export const memberAction = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('invite'),
    request: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      // JSON Schema clients vary in support for Unicode property escapes.
      .refine((name) => !/[\p{Cc}\p{Cf}]/u.test(name))
      .describe('A trimmed name without Unicode control or format characters (Cc and Cf).'),
    roles,
  }),
  z.strictObject({ action: z.literal('roles'), ...current, roles }),
  z.strictObject({ action: z.literal('reset'), ...current, roles }),
  z.strictObject({ action: z.literal('disable'), ...current }),
])
export const redeemInvitation = z.strictObject({ code: z.string().trim().min(1).max(128) })
export type DirectoryMember = Member & {
  source: 'config' | 'enterprise' | 'local'
  version: number
  state: 'active' | 'pending' | 'expired' | 'disabled'
  expires?: string
}
export type DirectoryList = { enabled: boolean; items: DirectoryMember[] }
export type Issued = { id: string; code?: string; expires?: string }
export type MemberAction = z.infer<typeof memberAction>
