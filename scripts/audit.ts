import { parseArgs } from 'node:util'
import { AuditFailure, collectSegment, verifySegment } from './audit-segment.ts'
async function run() {
  const str = { type: 'string' } as const
  const { tokens, positionals, values } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      from: str,
      to: str,
      resume: str,
      origin: str,
      project: str,
      'key-file': str,
      'checkpoint-sha256': str,
      batches: str,
    },
  })
  const flags = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  const {
    from,
    to,
    origin,
    project,
    resume,
    batches,
    'key-file': keyFile,
    'checkpoint-sha256': pin,
  } = values
  if (
    positionals.length !== 1 ||
    new Set(flags).size !== flags.length ||
    Object.values(values).some((v) => !v.trim())
  )
    throw Error()
  if (positionals[0] === 'verify' && from && flags.length === (pin ? 2 : 1))
    return verifySegment(from, pin)
  if (
    positionals[0] === 'collect' &&
    !from &&
    origin &&
    project &&
    keyFile &&
    to &&
    (!batches || /^([1-9]|1[0-9]|20)$/.test(batches))
  ) {
    return collectSegment({
      origin,
      project,
      keyFile,
      to,
      resume,
      pin,
      batches: batches ? Number(batches) : undefined,
    })
  }
  throw Error()
}
try {
  console.info(JSON.stringify(await run(), null, 2))
} catch (err) {
  console.error(
    err instanceof AuditFailure
      ? err.message
      : 'Audit collection failed. Check command options, trusted origin, local files and access.',
  )
  process.exitCode = 1
}
