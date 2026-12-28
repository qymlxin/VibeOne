import { z } from 'zod'
import { setupTemplate, type SetupTemplate } from './setup.ts'

export const projectTemplate = z
  .strictObject({
    format: z.literal('io.vibeone.project.v1'),
    template: setupTemplate,
    reuse: z.array(z.string().min(1).max(32)).max(32),
  })
  .refine(
    ({ template, reuse }) =>
      new Set(reuse).size === reuse.length &&
      reuse.every((id) => template.members.some((m) => m.id === id)),
    'Existing identities must be unique and present in the project',
  )
export type ProjectTemplate = z.infer<typeof projectTemplate>
export const extendProject = (template: SetupTemplate, reuse: string[]) =>
  projectTemplate.parse({ format: 'io.vibeone.project.v1', template, reuse })
export const projectFile = (template: SetupTemplate) =>
  'vibeone-' + template.project + '.project.json'
export const projectCommand = (template: SetupTemplate) =>
  'npm run projects -- plan --dir .vibeone/company --from ./' + projectFile(template)
