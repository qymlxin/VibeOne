import { supervise, type Parent } from './channel.ts'

// Entry point for the bundled Electron utility process only. There is no CLI
// mode, server environment fallback, renderer bridge or automatic login.
const parent = (process as NodeJS.Process & { parentPort?: Parent }).parentPort
if (!parent) {
  process.exitCode = 1
} else {
  const lifetime = new AbortController()
  for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP', 'disconnect'] as const)
    process.once(event, () => lifetime.abort())
  // Let the final status message leave before releasing the parent channel.
  const exit = (code: number) => setImmediate(() => process.exit(code))
  void supervise(parent, process.env.HOME, lifetime.signal).then(exit, () => exit(1))
}
