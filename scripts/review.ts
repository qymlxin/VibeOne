import { realpathSync } from 'node:fs'
import { isInside } from '../apps/runner/workspace.ts'
import { parseArgs } from 'node:util'
import { checkReview, ensure, ReviewError } from './review-local.ts'
import { reviewHost } from './review-host.ts'

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: 'string' },
      source: { type: 'string' },
      from: { type: 'string' },
      ticket: { type: 'string' },
      repo: { type: 'string' },
      confirm: { type: 'string' },
    },
  })
  const { host, source, from, ticket, repo, confirm } = values
  const [op] = positionals
  ensure(
    positionals.length === 1 && op && ['check', 'plan', 'open', 'inspect'].includes(op) && source,
    'Use check, plan, open or inspect and supply --source BRANCH',
  )
  ensure(
    op === 'open' ? Boolean(confirm) : confirm === undefined,
    'Only open requires --confirm APPROVAL',
  )
  if (op === 'inspect') {
    ensure(host && !from && !ticket && !repo, 'Use inspect --host DIR --source BRANCH')
    return reviewHost(host, source).inspect()
  }
  ensure(
    repo && ticket && from,
    'Supply --repo TRUSTED_CLONE --ticket FILE --from EXPORTED_DIRECTORY',
  )
  const checked = checkReview({ source, repo, ticket, from })
  if (op === 'check') {
    ensure(!host, 'Offline check does not take --host')
    return { status: 'verified', review: checked }
  }
  ensure(host, 'Supply --host PRIVATE_REVIEW_DIRECTORY')
  const reserved = realpathSync(host)
  for (const dir of [repo, from]) {
    const path = realpathSync(dir)
    ensure(
      !isInside(path, reserved) && !isInside(reserved, path),
      'Keep publisher credentials outside repositories and export directories',
    )
  }
  const publisher = reviewHost(host, source)
  return op === 'open' ? publisher.open(checked, confirm!) : publisher.plan(checked)
}
try {
  const result = await main()
  console.log(JSON.stringify(result, null, 2))
  if (result.status === 'unresolved') process.exitCode = 2
} catch (error) {
  console.error(
    error instanceof ReviewError
      ? error.message
      : 'Review failed. Verify arguments, private file permissions, review records and provider responses.',
  )
  process.exitCode = 1
}
