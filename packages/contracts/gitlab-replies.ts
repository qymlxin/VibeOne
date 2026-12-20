import { z } from 'zod'

export const gitlabProjectUrl = z
  .url({ protocol: /^https$/ })
  .max(1000)
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return (
      url.href === value &&
      url.origin.length <= 360 &&
      // URL.search and URL.hash hide an empty delimiter that would consume the issue path.
      !/[?#]/.test(value) &&
      !url.username &&
      !url.password &&
      /^\/[\w.-]+(?:\/[\w.-]+)+$/.test(url.pathname)
    )
  })

// GitLab exposes Project and Note parent IDs through GraphQL Int fields.
export const gitlabGraphqlInt = z.int().positive().max(2_147_483_647)
export const gitlabReplyPolicy = z
  .strictObject({
    readerId: z.int().positive(),
    authors: z.array(z.int().positive()).min(1).max(100),
    serviceId: z.int().positive().optional(),
    audienceApproved: z.literal(true),
  })
  .refine(({ readerId, authors, serviceId }) => {
    const ids = [readerId, ...authors]
    if (serviceId !== undefined) ids.push(serviceId)
    return ids.length === new Set(ids).size
  })

export function gitlabGraphql(projectUrl: string) {
  return new URL(projectUrl).origin + '/api/graphql'
}
