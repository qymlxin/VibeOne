import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { blankHost, invalidHost } from '../packages/contracts/host-values.ts'
import { applyHostAccess, planHostAccess } from './host-permissions.ts'

function identity(name: string) {
  const user = 'vo-' + name
  const query = (binary: string, args: string[]) =>
    execFileSync('/usr/bin/' + binary, args, {
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim()
  const uid = Number(query('id', ['-u', user]))
  const gid = Number(query('id', ['-g', user]))
  const [group, , number, members] = query('getent', ['group', user]).split(':')
  if (
    ![uid, gid].every((n) => Number.isSafeInteger(n) && n > 0) ||
    group !== user ||
    number !== String(gid) ||
    (members !== '' && members !== user)
  )
    throw Error()
  return { directory: '/var/lib/vibeone-' + name, uid, gid, admin: 0 }
}
async function main() {
  const {
    positionals,
    values: v,
    tokens,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: { name: { type: 'string' }, confirm: { type: 'string' } },
  })
  const [op] = positionals
  if (
    positionals.length !== 1 ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(v).length ||
    !v.name ||
    invalidHost({ ...blankHost, release: v.name, hostname: 'desk.corp.test' }) ||
    !(
      (op === 'plan' && v.confirm === undefined) ||
      (op === 'apply' && /^[0-9a-f]{64}$/.test(v.confirm ?? ''))
    )
  )
    throw Error()
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || !process.setgroups) throw Error()
  process.setgroups([])
  const host = identity(v.name)
  try {
    console.info(
      JSON.stringify(
        op === 'plan' ? planHostAccess(host) : await applyHostAccess(host, v.confirm!),
        null,
        2,
      ),
    )
  } catch (error) {
    const detail =
      error instanceof Error && !('code' in error)
        ? error.message
        : 'Check the instance paths, account and permissions'
    console.error(detail)
    process.exitCode = 1
  }
}
await main().catch(() => {
  console.error(
    'Use host:access plan --name NAME or apply --name NAME --confirm DIGEST as Linux administrator with a dedicated vo-NAME account and group',
  )
  process.exitCode = 1
})
