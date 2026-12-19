import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { settings } from './settings.ts'
import { cluster, describe } from './cluster.ts'
import { delivery } from './delivery.ts'
import { listen } from './listener.ts'
import { Journal, type Entry } from './journal.ts'

function print(entry?: Entry) {
  if (!entry) {
    console.info('No unfinished attempt')
    return
  }
  const { attempt, release, requirement, action, artifact } = entry.job
  console.info(
    JSON.stringify(
      {
        attempt,
        release,
        requirement,
        action,
        artifact,
        state: entry.state,
        updatedAt: entry.updatedAt,
        report: entry.report,
      },
      null,
      2,
    ),
  )
}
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
  const data = join(root, 'data'),
    db = join(data, 'attempts.sqlite')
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
  if (command !== 'serve' && !existsSync(db)) throw Error('Missing journal')
  mkdirSync(data, { mode: 0o700, recursive: true })
  const journal = new Journal(db, spec)
  try {
    if (command === 'status') {
      const row = attempt ? journal.get(attempt) : journal.active()
      if (attempt && !row) throw Error('Unknown attempt')
      print(row)
      return
    }
    if (command === 'recover') {
      const result = await delivery(spec, secrets, journal).recover(
        attempt!,
        new AbortController().signal,
        !!option,
      )
      print(result)
      if (result.state !== 'settled') process.exitCode = 1
      return
    }
    const service = await listen(spec, secrets, journal)
    console.info('Deployment receiver · http://127.0.0.1:' + spec.port + '/deploy')
    const held = journal.active()
    if (held)
      console.warn(
        'Review unfinished attempt before accepting more changes',
        held.job.attempt,
        held.state,
      )
    await new Promise<void>((done) => {
      const close = () => {
        process.off('SIGINT', close)
        process.off('SIGTERM', close)
        done()
      }
      process.once('SIGINT', close)
      process.once('SIGTERM', close)
    })
    await service.close()
  } finally {
    journal.close()
  }
}
main().catch(() => {
  console.error(
    'Receiver unavailable. Check the private directory, destination, attempt, journal and listener.',
  )
  process.exitCode = 1
})
