import { doctor, engineAvailable } from './doctor.ts'
import { settings } from './settings.ts'

async function main(args: string[]) {
  if (args.length === 1 && args[0] === '--doctor') {
    const report = await doctor(process.env)
    console.info(JSON.stringify(report))
    if (!report.ready) process.exitCode = 1
    return
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check'))
    throw Error('Invalid arguments')
  const shutdown = new AbortController()
  for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, () => shutdown.abort())
  // The diagnostic route must still work when a worker dependency is missing.
  const [{ connect }, { serve }] = await Promise.all([import('./host.ts'), import('./node.ts')])
  // The standalone operator node keeps its complete, pinned SDK requirement.
  if (!(await engineAvailable('codex')) || !(await engineAvailable('claude')))
    throw Error('Unavailable SDK')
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
}

try {
  await main(process.argv.slice(2))
} catch {
  console.error(
    'Chat node unavailable. Check the node settings, workspace, state directory and Host access.',
  )
  process.exitCode = 1
}
