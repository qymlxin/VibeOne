import { z } from 'zod'

export const mergeTarget = z.strictObject({
  provider: z.enum(['github', 'gitlab']),
  projectId: z.int().positive(),
  projectUrl: z.string().max(1000),
  branch: z
    .string()
    .min(1)
    .max(180)
    .refine((value) =>
      value
        .split('/')
        .every(
          (part) =>
            /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part) &&
            !part.includes('..') &&
            !part.endsWith('.') &&
            !part.endsWith('.lock'),
        ),
    ),
})

export type MergeTarget = z.infer<typeof mergeTarget>
// Only canonical, unencoded project paths on the API origin configured by the operator.
export function validProject(target: MergeTarget) {
  const { projectUrl, provider } = target
  if (!URL.canParse(projectUrl)) return false
  const u = new URL(projectUrl)
  const parts = u.pathname.slice(1).split('/')
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.href !== projectUrl ||
    u.origin + u.pathname !== projectUrl ||
    u.origin.length > 360 ||
    u.pathname.endsWith('.git') ||
    parts.length < 2 ||
    !parts.every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,254}$/.test(part) && !part.endsWith('.'))
  )
    return false
  if (provider === 'github')
    return (
      u.origin === 'https://github.com' &&
      parts.length === 2 &&
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(parts[0]!) &&
      parts[1]!.length <= 100
    )
  return u.hostname !== 'github.com' && u.hostname !== 'api.github.com'
}

export function publicTarget({
  provider,
  projectId,
  projectUrl,
  branch,
}: MergeTarget): MergeTarget {
  return { provider, projectId, projectUrl, branch }
}

export type MergeEvidence = MergeTarget & {
  number?: number
} & (
    | { state: 'checking' | 'missing' | 'skipped' | 'unavailable' | 'mismatch' }
    | { state: 'matched'; number: number; commit: string; url: string }
  )
