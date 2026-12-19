import { z } from 'zod'
import { permissions } from '../../packages/contracts/model.ts'

const identity = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, '账号用小写字母、数字或下划线，以字母开头，最长 32 位。')
  .refine(
    (value) => !['pipeline', 'alertmanager', 'recovery'].includes(value),
    '该账号由系统保留，请换一个。',
  )
const label = z
  .string()
  .trim()
  .min(1, '请填写名称。')
  .max(100, '名称最多 100 个字符。')
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), '名称请使用单行文字。')
const member = z.strictObject({ id: identity, name: label, role: z.enum(permissions) })
const health = z
  .string()
  .min(1, '请填写预发健康地址或关闭此项。')
  .max(512, '地址长度不能超过 512。')
  .refine((value) => {
    try {
      const url = new URL(value)
      return (
        url.protocol === 'https:' &&
        (url.href === value || url.href === value + '/') &&
        !url.password &&
        !url.username &&
        !value.includes('?') &&
        !value.includes('#')
      )
    } catch {
      return false
    }
  }, '请用完整 HTTPS 地址，去掉凭据、查询和片段。')

export const setupTemplate = z
  .strictObject({
    format: z.literal('io.vibeone.setup.v1'),
    project: z
      .string()
      .regex(/^[A-Z][A-Z0-9]{1,11}$/, '项目编号用 2 至 12 位大写字母或数字，以字母开头。'),
    name: label,
    separateReviews: z.boolean(),
    requirePrototype: z.boolean(),
    members: z.array(member).min(1, '至少需要一位管理员。').max(32, '最多添加 32 位成员。'),
    services: z.strictObject({
      intake: z.boolean(),
      runner: z.boolean(),
      alerts: z.boolean(),
      metrics: z.boolean(),
      github: z
        .string()
        .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/, '请按组织名/仓库名填写。')
        .refine((value) => !['.', '..'].includes(value.split('/')[1]!), '请填写有效仓库名。')
        .optional(),
      stage: health.optional(),
    }),
  })
  .superRefine(({ members, separateReviews }, ctx) => {
    const seen = new Set<string>()
    for (const [index, entry] of members.entries()) {
      if (seen.has(entry.id))
        ctx.addIssue({
          code: 'custom',
          path: ['members', index, 'id'],
          message: '账号重复，请为每位成员使用唯一账号。',
        })
      seen.add(entry.id)
    }
    if (!members.some((m) => m.role === 'admin'))
      ctx.addIssue({ code: 'custom', path: ['members'], message: '请保留至少一位管理员。' })
    if (
      separateReviews &&
      members.filter((m) => m.role === 'admin' || m.role === 'reviewer').length < 2
    )
      ctx.addIssue({
        code: 'custom',
        path: ['members'],
        message: '独立评审需要管理员以外的另一位评审人或管理员。',
      })
  })
export type SetupTemplate = z.infer<typeof setupTemplate>
export const fileName = (template: SetupTemplate) => 'vibeone-' + template.project + '.setup.json'
export function setupCommands(template: SetupTemplate) {
  const file = './' + fileName(template),
    dir = '.vibeone/' + template.project
  return [
    'npm run instance:plan -- --from ' + file,
    'npm run instance:init -- --from ' + file + ' --dir ' + dir,
    'npm run instance:check -- --dir ' + dir,
    'npm run instance:start -- ' + dir,
  ].join('\n')
}
export const memberRef = (id: string) =>
  id === 'owner' ? 'VIBEONE_OWNER_KEY' : 'VIBEONE_MEMBER_' + id.toUpperCase()
export const serviceRefs = {
  runner: 'VIBEONE_RUNNER_TOKEN',
  intake: 'VIBEONE_INTAKE_KEY',
  alerts: 'VIBEONE_ALERT_KEY',
  metrics: 'VIBEONE_METRICS_KEY',
  github: 'VIBEONE_GITHUB_KEY',
} as const
export function credentialFiles(t: SetupTemplate) {
  return [
    ...t.members.map((m) => memberRef(m.id)),
    ...(Object.keys(serviceRefs) as (keyof typeof serviceRefs)[])
      .filter((k) => t.services[k])
      .map((k) => serviceRefs[k]),
  ]
}
