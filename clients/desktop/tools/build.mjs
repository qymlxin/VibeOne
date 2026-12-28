import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync, rmSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { checked, selected, localApps } from './catalog.mjs'

const dir = fileURLToPath(new URL('../', import.meta.url))
const crate = join(dir, '../../crates/workspace-tools')
const prod = process.argv.includes('--release')
if (!process.argv.includes('--web-only'))
  execFileSync('cargo', ['build', '--locked', ...(prod ? ['--release'] : [])], {
    cwd: crate,
    stdio: 'inherit',
  })
const out = join(dir, 'dist', 'tools')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
copyFileSync(
  join(crate, 'target', prod ? 'release' : 'debug', 'vibeone-tools'),
  join(dir, 'dist/vibeone-tools'),
)
const names = selected(process.env.VIBEONE_APPS)
const source = (name) =>
  localApps.has(name) ? './tools/' + name + '/' : 'vibeone-plugins/' + name + '/src/'
const catalog = names.map((name) =>
  checked(
    name,
    JSON.parse(
      readFileSync(
        join(
          dir,
          localApps.has(name) ? 'tools' : 'node_modules/vibeone-plugins',
          name,
          'plugin.json',
        ),
      ),
    ),
  ),
)
writeFileSync(join(out, 'catalog.json'), JSON.stringify(catalog))
copyFileSync(join(dir, 'tools/index.html'), join(out, 'index.html'))
// Isolated offline origin. Each panel module is loaded on demand and shares React.
const generated = catalog.map(({ name, manifest }) => {
  const path = source(name)
  const accessory = name === 'browser' ? ',accessory:()=>import("./tools/browser/notes.jsx")' : ''
  return (
    '{name:' +
    JSON.stringify(name) +
    ',manifest:' +
    JSON.stringify(manifest) +
    ',load:()=>import("' +
    path +
    'app.jsx")' +
    accessory +
    '}'
  )
})
const styles = names.map((name) => 'import "' + source(name) + 'styles.css"').join('\n')
const result = await build({
  absWorkingDir: dir,
  entryPoints: {
    panel: 'tools/panel.jsx',
    ...(names.includes('reader') ? { 'reader-parse': 'tools/reader/worker.mjs' } : {}),
  },
  outdir: out,
  format: 'esm',
  splitting: true,
  bundle: true,
  platform: 'browser',
  target: 'chrome136',
  legalComments: 'eof',
  minify: prod,
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
  plugins: [
    {
      name: 'pinned-panels',
      setup(api) {
        api.onResolve({ filter: /^pinned-panels$/ }, () => ({
          path: 'catalog',
          namespace: 'local',
        }))
        api.onLoad({ filter: /.*/, namespace: 'local' }, () => ({
          resolveDir: dir,
          contents: styles + '\nexport const catalog=[' + generated.join(',') + ']',
        }))
        // Keep Pierre rendering but request patches lazily and select the index explicitly.
        api.onResolve({ filter: /^\.\/ChangeStack\.jsx$/ }, () => ({
          path: join(dir, 'tools/diffs.jsx'),
        }))
      },
    },
  ],
})
for (const file of Object.keys(result.metafile.inputs)) {
  if (file.includes('vibeone-plugins/agent-')) throw Error('Unexpected adapter')
}
if (names.includes('reader')) {
  const notices = ['marked', 'parse5', 'entities'].map((name) => {
    const base = join(dir, 'node_modules', name)
    const { version } = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8'))
    return name + ' ' + version + '\n' + readFileSync(join(base, 'LICENSE'), 'utf8')
  })
  writeFileSync(join(out, 'reader-NOTICES.txt'), notices.join('\n\n'))
}
console.log('Desktop Apps', names.join(', '))
