import { connect } from './host.ts'
import { serve } from './node.ts'
import { settings } from './settings.ts'

const shutdown = new AbortController()
for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, () => shutdown.abort())
try {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check'))
    throw Error('Invalid arguments')
  const config = settings(process.env)
  if (args.length) {
    console.info(
      JSON.stringify({
        project: config.project,
        instance: config.instance,
        engines: Object.keys(config.keys),
        edit: config.edit,
        ...(config.interactive ? { interactive: true } : {}),
      }),
    )
  } else {
    await serve(config, connect(config), shutdown.signal)
  }
} catch {
  console.error(
    'Chat node unavailable. Check the node settings, workspace, state directory and Host access.',
  )
  process.exitCode = 1
}
