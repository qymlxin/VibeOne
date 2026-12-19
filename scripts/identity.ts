import { parseArgs } from 'node:util'
import { identityReview, applyIdentity } from './identity-setup.ts'
function run() {
  const options = {
    dir: { type: 'string' },
    from: { type: 'string' },
    subjects: { type: 'string' },
    'client-secret': { type: 'string' },
    confirm: { type: 'string' },
  } as const
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    allowPositionals: true,
    options,
  })
  const flags = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  const { dir, from, confirm, subjects, 'client-secret': clientSecret } = values
  if (!dir || !from || positionals.length !== 1 || new Set(flags).size !== flags.length)
    throw Error('Supply one action, --dir INSTANCE and --from PLAN')
  const files = { from, subjects, clientSecret }
  if (positionals[0] === 'plan' && confirm === undefined) return identityReview(dir, files)
  if (positionals[0] === 'apply' && confirm) return applyIdentity(dir, files, confirm)
  throw Error('Use plan, or apply --confirm REVIEWED_DIGEST')
}
try {
  console.info(JSON.stringify(run(), null, 2))
} catch (err) {
  console.error(
    err instanceof Error && err.name === 'Error' && !('code' in err)
      ? err.message
      : 'Invalid identity arguments, configuration or files',
  )
  process.exitCode = 1
}
