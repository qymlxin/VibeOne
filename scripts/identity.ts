import { parseArgs } from 'node:util'
import { identityReview, applyIdentity } from './identity-setup.ts'
import { checkIdentityService } from '../apps/server/oidc.ts'
import { identityPlan } from '../packages/contracts/identity-plan.ts'
import { instanceData, jsonFile } from './instance-files.ts'
async function run() {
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
  if (positionals.length === 1 && positionals[0] === 'check' && flags.length === 1) {
    if (from) {
      const parsed = identityPlan.safeParse(jsonFile(from))
      if (parsed.success && parsed.data.action === 'connect')
        return checkIdentityService(parsed.data)
    }
    if (dir) {
      const settings = instanceData(dir).settings.oidc
      if (settings) return checkIdentityService(settings)
    }
    throw Error('Supply a first setup plan or an instance with OIDC enabled')
  }
  if (!dir || !from || positionals.length !== 1 || new Set(flags).size !== flags.length)
    throw Error('Supply one action, --dir INSTANCE and --from PLAN')
  const files = { from, subjects, clientSecret }
  if (positionals[0] === 'plan' && confirm === undefined) return identityReview(dir, files)
  if (positionals[0] === 'apply' && confirm) return applyIdentity(dir, files, confirm)
  throw Error('Use plan, or apply --confirm REVIEWED_DIGEST')
}
try {
  const result = await run()
  if ('compatible' in result && !result.compatible) process.exitCode = 2
  console.info(JSON.stringify(result, null, 2))
} catch (err) {
  console.error(
    err instanceof Error && err.name === 'Error' && !('code' in err)
      ? err.message
      : 'Invalid identity arguments, configuration or files',
  )
  process.exitCode = 1
}
