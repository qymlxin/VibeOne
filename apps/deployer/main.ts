import { settings } from './settings.ts'
import { cluster, describe } from './cluster.ts'
import { delivery } from './delivery.ts'
import { listen } from './listener.ts'
import { control } from './control.ts'
async function main() {
  process.umask(0o077)
  const [command, dir, attempt, option, ...other] = process.argv.slice(2)
  if (
    !dir ||
    !command ||
    !['check', 'inspect', 'serve', 'status', 'recover'].includes(command) ||
    other.length ||
    (command === 'recover' && !attempt) ||
    (attempt && (!['status', 'recover'].includes(command) || !/^[a-f0-9-]{36}$/.test(attempt))) ||
    (option && (option !== '--verified-unchanged' || command !== 'recover'))
  ) {
    console.error(
      'Usage: npm run deployer -- (check|inspect|serve|status|recover) DIRECTORY [ATTEMPT] [--verified-unchanged]',
    )
    process.exitCode = 2
    return
  }
  const { root, spec, secrets } = settings(dir)
  if (command === 'inspect') {
    const current = await cluster(spec, secrets).read()
    console.info(JSON.stringify(describe(spec, current), null, 2))
    return
  }
  if (command === 'check') {
    console.info(
      JSON.stringify(
        {
          project: spec.project,
          environment: spec.environment,
          image: spec.image,
          port: spec.port,
        },
        null,
        2,
      ),
    )
    return
  }

  await control({
    root,
    spec,
    command,
    attempt,
    verified: !!option,
    listen: (journal) => listen(spec, secrets, journal),
    recover: (journal, ...args) => delivery(spec, secrets, journal).recover(...args),
  })
}
main().catch(() => {
  console.error(
    'Receiver unavailable. Check the private directory, destination, attempt, journal and listener.',
  )
  process.exitCode = 1
})
