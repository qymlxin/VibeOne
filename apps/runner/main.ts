import { readFileSync } from 'node:fs'
import { serveWorker } from './worker.ts'

function env(name: string) {
  const file = process.env[name + '_FILE']
  if (file && process.env[name]) throw Error('Ambiguous secret source: ' + name)
  return (file ? readFileSync(file, 'utf8') : (process.env[name] ?? '')).trim()
}
const shutdown = new AbortController()
process.once('SIGTERM', () => shutdown.abort())
process.once('SIGINT', () => shutdown.abort())
await serveWorker(
  {
    url: env('VIBEONE_ORIGIN'),
    project: env('VIBEONE_PROJECT'),
    token: env('VIBEONE_RUNNER_TOKEN'),
    repo: env('VIBEONE_REPOSITORY'),
    root: env('VIBEONE_CHECKOUTS'),
    keys: { codex: env('OPENAI_API_KEY'), claude: env('ANTHROPIC_API_KEY') },
    shareDiff: env('VIBEONE_SHARE_DIFF') === '1',
  },
  shutdown.signal,
)
