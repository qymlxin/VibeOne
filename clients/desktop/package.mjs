import { packager } from '@electron/packager'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import './icon.mjs'

const root = fileURLToPath(new URL('./', import.meta.url))
const out = join(root, 'dist')
const { name, version, main, type, productName, devDependencies } = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
)
const dir = mkdtempSync(join(tmpdir(), 'vibeone-shell-'))
try {
  // An allowlist keeps checkout data, tests, credentials and build tools out.
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, version, main, type, productName }),
  )
  for (const item of ['main.mjs', 'policy.mjs']) copyFileSync(join(root, item), join(dir, item))
  copyFileSync(join(out, 'vibeone.png'), join(dir, 'vibeone.png'))
  const paths = await packager({
    name: productName,
    dir,
    out,
    asar: true,
    prune: false,
    overwrite: true,
    appBundleId: 'org.vibeone.chat.desktop',
    electronVersion: devDependencies.electron,
    icon: join(out, 'vibeone'),
  })
  console.info(paths.join('\n'))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
