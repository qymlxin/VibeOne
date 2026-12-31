import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const base = fileURLToPath(new URL('./', import.meta.url))
export async function buildView(outdir) {
  await mkdir(outdir, { recursive: true })
  await copyFile(join(base, 'setup.html'), join(outdir, 'index.html'))
  await copyFile(join(base, 'connection.html'), join(outdir, 'connection.html'))
  for (const theme of ['light', 'dark']) {
    const name = 'vibeone-stacked-mark' + (theme === 'dark' ? '-dark' : '') + '.svg'
    await copyFile(join(base, '../../../assets/brand', name), join(outdir, theme + '.svg'))
  }
  await build({
    absWorkingDir: base,
    entryPoints: ['setup.jsx', 'connection.jsx'],
    outdir,
    bundle: true,
    platform: 'browser',
    minify: true,
    jsx: 'automatic',
    legalComments: 'eof',
    target: 'chrome136',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
}
