import { parseArgs } from 'node:util'
import { reviewProject, createProject } from './project-setup.ts'
function run() {
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    allowPositionals: true,
    options: { dir: { type: 'string' }, from: { type: 'string' }, confirm: { type: 'string' } },
  })
  const flags = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  const { dir, from, confirm } = values
  if (!dir || !from || positionals.length !== 1 || new Set(flags).size !== flags.length)
    throw Error('Supply one command, --dir INSTANCE and --from PROJECT_FILE')
  if (positionals[0] === 'plan' && confirm === undefined) return reviewProject(dir, from)
  if (positionals[0] === 'add' && confirm) return createProject(dir, from, confirm)
  throw Error('Use plan, or add --confirm REVIEWED_DIGEST')
}
try {
  console.info(JSON.stringify(run(), null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Invalid project request')
  process.exitCode = 1
}
