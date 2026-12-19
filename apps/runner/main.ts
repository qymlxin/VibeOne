import { configured } from './sdk.ts'
import { checkWorker, SettingsError } from './settings.ts'
import { serveWorker } from './worker.ts'

const args = process.argv.slice(2)
const shutdown = new AbortController()
process.once('SIGTERM', () => shutdown.abort())
process.once('SIGINT', () => shutdown.abort())
try {
  if (args.length > 1 || (args.length && args[0] !== '--check'))
    throw new SettingsError('Use worker or worker:check.')
  const options = await checkWorker(process.env)
  if (args.length) {
    console.info(
      JSON.stringify({
        project: options.project,
        engines: configured(options.keys),
        shareDiff: options.shareDiff,
        localCheckout: 'verified',
      }),
    )
  } else {
    await serveWorker(options, shutdown.signal)
  }
} catch (error) {
  console.error(
    error instanceof SettingsError
      ? error.message
      : 'Worker startup failed. Check the local configuration.',
  )
  process.exitCode = 1
}
