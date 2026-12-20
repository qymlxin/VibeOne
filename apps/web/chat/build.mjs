import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { browserNotices, checkBrowserNotices } from '../../../scripts/browser-notices.ts'

const root = fileURLToPath(new URL('./', import.meta.url))
const core = fileURLToPath(new URL('../../../crates/client-core/', import.meta.url))
execFileSync(
  'cargo',
  [
    'build',
    '--release',
    '--locked',
    '--target',
    'wasm32-unknown-unknown',
    '--no-default-features',
    '--target-dir',
    'target/chat',
  ],
  { cwd: core, stdio: 'inherit' },
)
const fileName = 'THIRD_PARTY_NOTICES.json'
const { output } = await build({
  root,
  configFile: false,
  plugins: [react()],
  build: { target: 'es2022', assetsInlineLimit: 0, license: { fileName } },
})
const licenses = JSON.parse(output.find((f) => f.fileName === fileName).source)
const notices = browserNotices(
  output.flatMap((item) => (item.type === 'chunk' ? item.moduleIds : item.originalFileNames)),
  root,
)
checkBrowserNotices(notices, licenses)
await writeFile(root + 'dist/' + fileName, JSON.stringify(notices, null, 2) + '\n')

const { stage } = await import('./stage.mjs')
await stage([])
