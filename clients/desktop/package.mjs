import { packager } from '@electron/packager'
import {
  cpSync,
  mkdirSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sealPreview } from './seal.mjs'
import './icon.mjs'

const root = fileURLToPath(new URL('./', import.meta.url))
const out = join(root, 'dist')
const { name, version, main, type, productName, devDependencies } = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
)
const quick = process.argv.includes('--quick')
const tools = quick || process.argv.includes('--tools')
if (quick && process.platform !== 'darwin') throw Error('The personal bundle requires macOS')
const stage = realpathSync(mkdtempSync(join(tmpdir(), 'vibeone-shell-')))
const dir = join(stage, 'app')
try {
  mkdirSync(dir)
  const resources = tools ? [join(out, 'vibeone-tools')] : []
  // An allowlist keeps checkout data, tests, credentials and build tools out.
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, version, main: quick ? 'quick/entry.mjs' : main, type, productName }),
  )
  if (!quick) copyFileSync(join(root, 'main.mjs'), join(dir, 'main.mjs'))
  copyFileSync(join(root, 'policy.mjs'), join(dir, 'policy.mjs'))
  copyFileSync(join(out, 'vibeone.png'), join(dir, 'vibeone.png'))
  if (quick) {
    const { addPersonal } = await import('./quick/package.mjs')
    resources.push(await addPersonal({ root, dir, stage }))
  }
  if (tools) {
    if (!quick && process.platform === 'darwin') {
      mkdirSync(join(dir, 'personal'))
      for (const item of ['retain.mjs', 'state.mjs', 'storage.cjs'])
        copyFileSync(join(root, 'personal', item), join(dir, 'personal', item))
    }
    mkdirSync(join(dir, 'tools'))
    const catalog = JSON.parse(readFileSync(join(out, 'tools', 'catalog.json')))
    for (const item of [
      ...(catalog.some((app) => app.name === 'alerts') ? ['alerts.mjs'] : []),
      'browser.mjs',
      'chat.cjs',
      'diagnostics.mjs',
      'local.cjs',
      'operations.mjs',
      'preferences.mjs',
      'pty.mjs',
      'requests.mjs',
      'roots.mjs',
      'tasks.mjs',
      'tray.mjs',
      'window.mjs',
    ]) {
      copyFileSync(join(root, 'tools', item), join(dir, 'tools', item))
    }
    cpSync(join(out, 'tools'), join(dir, 'tools'), { recursive: true })
  }
  const paths = await packager({
    extraResource: resources.length ? resources : undefined,
    name: productName,
    dir,
    out: quick ? join(out, 'personal') : tools ? join(out, 'workspace') : out,
    asar: true,
    prune: false,
    overwrite: true,
    appBundleId: quick ? 'org.vibeone.personal.desktop' : 'org.vibeone.chat.desktop',
    electronVersion: devDependencies.electron,
    icon: join(out, 'vibeone'),
  })
  if (process.platform === 'darwin') {
    for (const path of paths) sealPreview(join(path, productName + '.app'))
  }
  console.info(paths.join('\n'))
} finally {
  rmSync(stage, { recursive: true, force: true })
}
