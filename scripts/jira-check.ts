import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { configuration, projectKey, type Project } from '../apps/server/config.ts'
import { checkJiraSample } from '../apps/server/jira.ts'
import { inspect, localDirectory, readBounded } from './support-files.ts'

const projectLimit = 8 * 1024 * 1024
const sampleLimit = 512 * 1024
const selection = z.object({
  projects: z.array(z.object({ id: projectKey, jira: z.unknown().optional() })),
})

// Never resolve secret references or require a running instance. The matching
// Jira binding is the only part of project.json used to check payloads.
function configured(directory: string, id: string) {
  const path = join(localDirectory(resolve(directory)), 'project.json')
  const file = inspect(path)
  if (!file.info) throw Error()
  const bytes = readBounded(path, file.info, projectLimit)
  const config = selection.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  )
  const [project, duplicate] = config.projects.filter((p) => p.id === id)
  if (!project || duplicate) return
  const parsed = configuration.shape.projects.element.shape.jira.safeParse(project.jira)
  return parsed.success ? parsed.data : undefined
}

function check(path: string, link: NonNullable<Project['jira']>) {
  try {
    const file = inspect(path)
    if (!file.info) return 'unreadable'
    if (file.info.size > sampleLimit) return 'oversize'
    return checkJiraSample(readBounded(path, file.info, sampleLimit), link)
  } catch {
    return 'unreadable'
  }
}
function print(value: object, code: number) {
  process.stdout.write(
    JSON.stringify({
      offline: true,
      signatureChecked: false,
      permissionsChecked: false,
      ...value,
    }) + '\n',
  )
  process.exitCode = code
}
function run() {
  const str = { type: 'string' } as const
  let options
  try {
    options = parseArgs({
      options: { dir: str, project: str, sample: { ...str, multiple: true } },
      tokens: true,
      strict: true,
      allowPositionals: false,
    })
  } catch {
    return print({ error: 'usage' }, 2)
  }
  const { dir, project, sample } = options.values
  if (
    !dir?.trim() ||
    !project ||
    !projectKey.safeParse(project).success ||
    !sample?.length ||
    sample.length > 32 ||
    sample.some((p) => !p.trim()) ||
    options.tokens.length !== 2 + sample.length
  )
    return print({ error: 'usage' }, 2)
  let link
  try {
    link = configured(dir, project)
  } catch {
    return print({ error: 'configuration' }, 2)
  }
  if (!link) return print({ error: 'binding' }, 2)
  const results = sample.map((path, index) => ({
    sample: index + 1,
    status: check(resolve(path), link),
  }))
  const compatible = results.filter((s) => s.status === 'compatible').length
  const review = results.length - compatible
  print({ compatible, review, results }, review ? 1 : 0)
}
run()
