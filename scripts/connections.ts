import { parseArgs } from 'node:util'
import { activateChanges, history, planChanges } from './connection-changes.ts'
import { instanceData } from './instance-files.ts'
import { connectionInventory } from '../apps/server/connections.ts'
function main() {
  process.umask(0o077)
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      dir: { type: 'string' },
      from: { type: 'string' },
      revision: { type: 'string' },
      confirm: { type: 'string' },
      project: { type: 'string' },
    },
  })
  const [command] = positionals
  const flags = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  const dir = values.dir
  if (
    !dir ||
    positionals.length !== 1 ||
    new Set(flags).size !== flags.length ||
    flags.some((key) => !values[key as keyof typeof values])
  )
    throw Error('Choose an instance with --dir and supply each option once')
  if (command === 'inventory' && values.project && flags.length === 2) {
    const project = instanceData(dir).settings.projects.find((p) => p.id === values.project)
    if (!project) throw Error('Unknown project')
    return connectionInventory(project)
  }
  if (command === 'history' && flags.length === 1) return history(dir)
  if (command === 'plan' && values.from && flags.length === 2)
    return planChanges(dir, { from: values.from })
  if (command === 'apply' && values.from && values.confirm && flags.length === 3)
    return activateChanges(dir, { from: values.from }, values.confirm)
  if (command === 'rollback' && values.revision && flags.length === (values.confirm ? 3 : 2)) {
    const request = { revision: values.revision }
    return values.confirm
      ? activateChanges(dir, request, values.confirm)
      : planChanges(dir, request)
  }
  throw Error(
    'Use --dir DIR with inventory --project PROJECT, plan --from FILE, apply --from FILE --confirm DIGEST, history or rollback --revision ID [--confirm DIGEST]',
  )
}
try {
  console.info(JSON.stringify(main(), null, 2))
} catch (error) {
  console.error(
    error instanceof SyntaxError
      ? 'Invalid local JSON'
      : error instanceof Error && error.name === 'Error'
        ? error.message
        : 'Could not validate connection configuration',
  )
  process.exitCode = 1
}
