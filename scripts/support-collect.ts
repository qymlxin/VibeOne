import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { inspect, localDirectory, runtime, sameFile, storage } from './support-files.ts'
import {
  databaseReport,
  settingsReport,
  supportReport,
  reportLimit,
  type SupportReport,
} from './support-report.ts'

function probe(directory: string, part: 'configuration' | 'database', capturedAt: string) {
  const script = fileURLToPath(new URL('./support-probe.ts', import.meta.url))
  const result = spawnSync(
    process.execPath,
    [
      '--disable-warning=ExperimentalWarning',
      '--experimental-strip-types',
      '--max-old-space-size=192',
      script,
      part,
      capturedAt,
    ],
    {
      cwd: directory,
      env: {},
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 8000,
      killSignal: 'SIGKILL',
      maxBuffer: reportLimit,
    },
  )
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code
    return { state: code === 'ETIMEDOUT' || code === 'ENOBUFS' ? 'limited' : 'unreadable' }
  }
  if (result.signal) return { state: 'limited' }
  if (result.status !== 0) return { state: 'unreadable' }
  try {
    const schema = part === 'database' ? databaseReport : settingsReport
    return schema.parse(JSON.parse(result.stdout))
  } catch {
    return { state: 'unreadable' }
  }
}

export function collectReport(directory: string): SupportReport {
  const root = localDirectory(directory)
  const before = inspect(root, 'directory')
  const capturedAt = new Date().toISOString()
  const report = {
    capturedAt,
    runtime: runtime(),
    storage: storage(root),
    database: probe(root, 'database', capturedAt),
    configuration: probe(root, 'configuration', capturedAt),
  }
  if (!before.info || !sameFile(before.info, inspect(root, 'directory').info))
    throw Error('Instance changed')
  return supportReport.parse(report)
}
