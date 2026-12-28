import { z } from 'zod'

const statusToken = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/)
const pointer = z
  .string()
  .max(200)
  .regex(/^(?:\/[A-Za-z0-9_.-]{1,64}){1,8}$/)
  .refine(
    (s) =>
      !s
        .split('/')
        .some((key) => ['__proto__', 'prototype', 'constructor', '.', '..'].includes(key)),
  )
export const businessRule = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('json'),
    pointer,
    expected: z.union([statusToken, z.boolean(), z.int32()]),
  }),
  z.strictObject({ kind: z.literal('text'), expected: statusToken }),
])
export type BusinessRule = z.infer<typeof businessRule>
export const businessProof = z.strictObject({
  kind: z.enum(['json', 'text']),
  status: z.literal(200),
})
export type BusinessProof = z.infer<typeof businessProof>

const local = ['127.0.0.1', 'localhost', '[::1]']
export function businessUrl(value: string) {
  if (value.length > 512 || !URL.canParse(value)) return false
  const url = new URL(value)
  return (
    (url.protocol === 'https:' || (url.protocol === 'http:' && local.includes(url.hostname))) &&
    (value === url.origin || value === url.origin + url.pathname) &&
    url.hostname.length > 0 &&
    url.port !== '0' &&
    /^\/(?:[A-Za-z0-9_~.-]+\/)*[A-Za-z0-9_~.-]*$/.test(url.pathname)
  )
}

// Match equivalent paths even if the controller accepts a trailing slash, query or local alias.
export function separateBusinessUrl(value: string, controls: string[]) {
  if (!businessUrl(value)) return false
  function route(raw: string) {
    const u = new URL(raw)
    const host = u.hostname.replace(/\.$/, '')
    const authority =
      (local.includes(host) ? 'localhost' : host) +
      ':' +
      (u.port || (u.protocol === 'https:' ? '443' : '80'))
    return (
      authority +
      decodeURIComponent(u.pathname).toLowerCase().replace(/\/+/g, '/').replace(/\/$/, '')
    )
  }
  try {
    const key = route(value)
    return controls.every((url) => route(url) !== key)
  } catch {
    return false
  }
}
