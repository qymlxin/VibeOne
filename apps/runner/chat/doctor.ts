import { settingsChecks } from './settings.ts'
import type { Engine } from './host.ts'

const ids = [
  'origin',
  'project',
  'instance',
  'credentials',
  'flags',
  'paths',
  'codexSdk',
  'claudeSdk',
] as const

// Keep SDK imports inside the existing adapters. Never construct clients, run a tool,
// inspect an install path or include an exception in the diagnostic response.
export async function engineAvailable(engine: Engine) {
  try {
    const adapter = engine === 'codex' ? await import('./codex.ts') : await import('./claude.ts')
    return await adapter.publicApiAvailable()
  } catch {
    return false
  }
}

export async function doctor(env: NodeJS.ProcessEnv) {
  const inputs = settingsChecks(env)
  const [codexSdk, claudeSdk] = await Promise.all([
    engineAvailable('codex'),
    engineAvailable('claude'),
  ])
  const results = { ...inputs, codexSdk, claudeSdk }
  const checks = ids.map((id) => ({ id, ok: results[id] === true }))
  return {
    mode: 'offline',
    ready: checks.every((item) => item.ok),
    checks,
    unchecked: ['filesystem', 'host', 'login', 'models', 'quota'],
  }
}
