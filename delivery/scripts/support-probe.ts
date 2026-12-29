// Private subprocess. No inherited environment, shell, network calls or raw errors.
try {
  const [part, capturedAt] = process.argv.slice(2)
  const now = Date.parse(capturedAt ?? '')
  if (!Number.isFinite(now)) throw Error()
  const root = process.cwd()
  let result
  if (part === 'database') result = (await import('./support-database.ts')).readDatabase(root, now)
  else if (part === 'configuration')
    result = (await import('./support-settings.ts')).readSettings(root)
  else throw Error()
  process.stdout.write(JSON.stringify(result))
} catch {
  process.exitCode = 1
}
export {}
