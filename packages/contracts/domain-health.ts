import { z } from 'zod'
import { dnsName } from './images.ts'

// A single fully qualified host. An alphabetic initial on the final label
// also excludes numeric addresses and legacy octal / hexadecimal IP forms.
export const domainName = z
  .string()
  .max(254)
  .regex(/^[A-Za-z0-9.-]+$/)
  .transform((value) => value.replace(/\.$/, '').toLowerCase())
  .refine(
    (value) => value.includes('.') && dnsName(value) && /^[a-z]/.test(value.split('.').at(-1)!),
  )
export const certificateDays = z.int().min(1).max(365)
export const dnsRecord = z.enum(['A', 'AAAA', 'CNAME'])
export type DnsRecord = z.infer<typeof dnsRecord>

const v4 = z.ipv4(),
  v6 = z.ipv6()
export function canonicalAnswer(type: DnsRecord, value: string) {
  if (type === 'CNAME') return domainName.safeParse(value).data
  if (type === 'A') return v4.safeParse(value).data
  const url = 'http://[' + value + ']/'
  if (!v6.safeParse(value).success || !URL.canParse(url)) return
  return new URL(url).hostname.slice(1, -1)
}

export function expectedAnswers(host: string, record: DnsRecord, values: string[]) {
  if (!values.length || values.length > (record === 'CNAME' ? 1 : 16)) return
  const answers = new Set<string>()
  for (const value of values) {
    const answer = canonicalAnswer(record, value)
    if (!answer || answer === host || answers.has(answer)) return
    answers.add(answer)
  }
  return [...answers].sort()
}

export const domainProof = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('tls'),
      minDays: certificateDays,
      remainingDays: z.int().positive(),
      expiresAt: z.iso.datetime(),
    })
    .refine((row) => row.remainingDays >= row.minDays),
  z
    .strictObject({
      type: z.literal('dns'),
      record: dnsRecord,
      matched: z.int().min(1).max(16),
    })
    .refine((row) => row.record !== 'CNAME' || row.matched === 1),
])
export type DomainProof = z.infer<typeof domainProof>
export function wholeDaysLeft(expires: number, now: number) {
  return Math.floor((expires - now) / 86_400_000)
}
