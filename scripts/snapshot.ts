import { parseArgs } from 'node:util'
import { snapshot, restore } from '../apps/server/recovery.ts'
const {
  positionals: [action],
  values: { from, to },
} = parseArgs({
  allowPositionals: true,
  options: { from: { type: 'string' }, to: { type: 'string' } },
})
try {
  if (!from || !to || !['backup', 'restore'].includes(action ?? ''))
    throw Error('Use backup or restore with --from and --to')
  const result = await (action === 'backup' ? snapshot : restore)(from, to)
  console.info(JSON.stringify(result, null, 2))
} catch (e) {
  console.error(
    e instanceof SyntaxError
      ? 'Invalid snapshot JSON'
      : e instanceof Error
        ? e.message
        : 'Snapshot failed',
  )
  process.exitCode = 1
}
