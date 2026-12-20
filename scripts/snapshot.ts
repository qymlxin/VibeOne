import { parseArgs } from 'node:util'
import { snapshot, restore, checkSnapshot } from '../apps/server/recovery.ts'

async function execute() {
  const option = { type: 'string' } as const
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      from: option,
      to: option,
      scratch: option,
      'sign-key': option,
      'verify-key': option,
      sha256: option,
    },
  })
  const [action] = positionals
  const { from, to, scratch, 'sign-key': signKey, 'verify-key': verifyKey, sha256 } = values
  const flags = tokens.flatMap((t) => (t.kind === 'option' ? [t.name] : []))
  if (
    positionals.length !== 1 ||
    !from ||
    new Set(flags).size !== flags.length ||
    Object.values(values).some((v) => !v.trim())
  )
    throw Error('Invalid snapshot arguments')
  if (action === 'backup' && to && !scratch && !verifyKey && !sha256)
    return snapshot(from, to, { signKey })
  if (action === 'restore' && to && !scratch && !signKey)
    return restore(from, to, { verifyKey, sha256 })
  if ((action === 'verify' || action === 'drill') && !to && !signKey)
    return checkSnapshot(from, action, { scratch, verifyKey, sha256 })
  throw Error('Invalid snapshot arguments')
}
try {
  const result = await execute()
  console.info(JSON.stringify(result, null, 2))
} catch (err) {
  // Do not print paths, malformed manifest fields, SQLite contents, or key material.
  const message = err instanceof Error ? err.message : ''
  if (err instanceof Error && 'code' in err && err.code === 'EEXIST')
    console.error('Destination already exists. Use a new directory.')
  else if (
    err instanceof Error &&
    err.name === 'Error' &&
    !('code' in err) &&
    /^(?:Snapshot |Invalid snapshot arguments|Expected |SQLite |Recovery |Both a signature|Unexpected file |Database version |Failed to checkpoint )/.test(
      message,
    )
  )
    console.error(message)
  else console.error('Snapshot operation failed. Check arguments, file access and contents.')
  process.exitCode = 1
}
