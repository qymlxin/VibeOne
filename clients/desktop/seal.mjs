import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// Seal the preview without a Keychain identity. Only the app and its immediate
// Electron framework/helper bundles are targets. Never sign SDK resources.
// --deep is used for verification only.
export function sealPreview(app) {
  const tool = '/usr/bin/codesign'
  const frameworks = join(app, 'Contents', 'Frameworks')
  const sign = (path) =>
    execFileSync(tool, ['--force', '--sign', '-', '--timestamp=none', path], { stdio: 'pipe' })
  for (const entry of readdirSync(frameworks, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/[.](?:framework|app)$/.test(entry.name)) continue
    const path = join(frameworks, entry.name)
    if (spawnSync(tool, ['--verify', '--strict', path], { stdio: 'ignore' }).status !== 0)
      sign(path)
  }
  sign(app)
  execFileSync(tool, ['--verify', '--deep', '--strict', app])
}
