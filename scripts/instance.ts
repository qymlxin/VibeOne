import { parseArgs } from 'node:util'
import { files, initialize, inventory, fromFile } from '../apps/server/instance.ts'
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string', default: '.vibeone/company' },
    project: { type: 'string', default: 'VO' },
    name: { type: 'string', default: 'VibeOne' },
    owner: { type: 'string', default: '管理员' },
    intake: { type: 'boolean' },
    alerts: { type: 'boolean' },
    metrics: { type: 'boolean' },
    runner: { type: 'boolean' },
    prototype: { type: 'boolean' },
    config: { type: 'string' },
    secrets: { type: 'string' },
  },
})
try {
  const target = files(values.dir)
  const action = positionals[0]
  if (positionals.length !== 1 || !['init', 'check'].includes(action!))
    throw Error('Use init or check')
  if (action === 'init') {
    if (values.config || values.secrets) throw Error('Initialization only writes inside --dir')
    initialize({ ...values, directory: target.dir })
    console.info('Configuration:', target.config)
    console.info('Owner key file:', target.secrets + '/VIBEONE_OWNER_KEY')
    console.info('Database directory:', target.data)
  }
  const config = fromFile(
    values.config ?? target.config,
    values.secrets ?? (values.config ? undefined : target.secrets),
  )
  console.info(JSON.stringify(inventory(config), null, 2))
} catch (e) {
  const code = (e as NodeJS.ErrnoException).code
  console.error(
    code === 'EEXIST'
      ? 'Destination exists. Choose a new --dir.'
      : e instanceof SyntaxError
        ? 'Invalid JSON'
        : e instanceof Error
          ? e.message
          : 'Could not validate instance',
  )
  process.exitCode = 1
}
