import { readFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  files,
  initialize,
  inventory,
  fromFile,
  initializeFromTemplate,
  planInstance,
} from '../apps/server/instance.ts'
const { positionals, values, tokens } = parseArgs({
  allowPositionals: true,
  tokens: true,
  options: {
    from: { type: 'string' },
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
function readTemplate(path: string): unknown {
  const info = statSync(path)
  if (!info.isFile() || info.size > 65536) throw Error('Use a regular JSON template up to 64 KiB')
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)))
  } catch {
    throw Error('Invalid setup JSON')
  }
}

function main() {
  const target = files(values.dir)
  const action = positionals[0]
  if (positionals.length !== 1 || !['plan', 'init', 'check'].includes(action!))
    throw Error('Use plan, init or check')
  const given = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  if (new Set(given).size !== given.length) throw Error('Use each option only once')
  if (action === 'plan') {
    if (!values.from || given.length !== 1) throw Error('Preview requires only --from FILE')
    console.info(JSON.stringify(planInstance(readTemplate(values.from)), null, 2))
    return
  }
  if (action === 'check' && values.from !== undefined)
    throw Error('Check the installed directory with --dir')
  if (action === 'init') {
    if (values.config || values.secrets) throw Error('Initialization only writes inside --dir')
    if (values.from !== undefined) {
      if (!values.from || !values.dir || !given.includes('dir') || given.length !== 2)
        throw Error('Template initialization requires only --from FILE --dir NEW_DIRECTORY')
      initializeFromTemplate(target.dir, readTemplate(values.from))
    } else initialize({ ...values, directory: target.dir })
    console.info('Configuration:', target.config)
    if (values.from !== undefined) console.info('Credential files:', target.secrets)
    else console.info('Owner key file:', target.secrets + '/VIBEONE_OWNER_KEY')
    console.info('Database directory:', target.data)
  }
  const config = fromFile(
    values.config ?? target.config,
    values.secrets ?? (values.config ? undefined : target.secrets),
  )
  console.info(JSON.stringify(inventory(config), null, 2))
}
try {
  main()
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
