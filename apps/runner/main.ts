import { parseArgs } from 'node:util'
import { configured } from './sdk.ts'
import { checkWorker, SettingsError } from './settings.ts'
import { serveWorker } from './worker.ts'
import { checkAccess, reviewWorker } from './probe.ts'

const shutdown = new AbortController()
process.once('SIGTERM', () => shutdown.abort())
process.once('SIGINT', () => shutdown.abort())
function argumentsForWorker() {
  try {
    const { values, tokens } = parseArgs({
      options: {
        check: { type: 'boolean' },
        probe: { type: 'boolean' },
        from: { type: 'string' },
        'plan-sha256': { type: 'string' },
      },
      tokens: true,
    })
    if (
      tokens.length !== Object.keys(values).length ||
      (values.check && values.probe) ||
      values.from === '' ||
      (values['plan-sha256'] !== undefined &&
        (!values.from || !/^[a-f0-9]{64}$/.test(values['plan-sha256'])))
    )
      throw Error()
    return values
  } catch {
    throw new SettingsError(
      'Use worker, worker:check or worker:probe with optional --from FILE [--plan-sha256 HEX].',
    )
  }
}
try {
  const args = argumentsForWorker()
  const local = await checkWorker(process.env)
  const options = args.from ? reviewWorker(local, args.from, args['plan-sha256']) : local
  const access =
    args.probe || (args.from && !args.check)
      ? await checkAccess(options, shutdown.signal)
      : undefined
  if (args.check || args.probe) {
    console.info(
      JSON.stringify({
        project: options.project,
        engines: configured(options.keys),
        shareDiff: options.shareDiff,
        localCheckout: 'verified',
        ...access,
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
