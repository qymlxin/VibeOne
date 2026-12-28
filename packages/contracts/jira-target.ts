import { z } from 'zod'
// Keep the connection draft, installed project and signed issue identity in sync.
export const jiraTarget = z.object({
  site: z
    .string()
    .regex(
      /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/,
      '请填写完整 Jira Cloud 站点地址，格式为 https://站点名.atlassian.net。',
    ),
  projectId: z.string().regex(/^[1-9]\d{0,19}$/, '请填写正整数形式的项目数字 ID。'),
  projectKey: z
    .string()
    .regex(
      /^[A-Z][A-Z0-9_]{1,31}$/,
      '项目键须为 2 至 32 位，以大写字母开头，仅含大写字母、数字和下划线。',
    ),
  label: z
    .string()
    .regex(/^[\w.-]{1,100}$/, '入站标签须为 1 至 100 位，仅含英文字母、数字、点、短横线和下划线。'),
})
