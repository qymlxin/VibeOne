import { settingsChecks } from './settings.ts'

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
export async function doctor(env: NodeJS.ProcessEnv) {
  const inputs = settingsChecks(env)
  const [codexSdk, claudeSdk] = await Promise.all([
    import('./codex.ts').then((adapter) => adapter.publicApiAvailable).catch(() => false),
    import('./claude.ts').then((adapter) => adapter.publicApiAvailable).catch(() => false),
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
