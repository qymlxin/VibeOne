import { resolve } from 'node:path'
import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'

const { outputFiles } = await build({
  entryPoints: ['study.jsx'],
  bundle: true,
  write: false,
  outdir: 'dist',
  jsx: 'automatic',
  alias: Object.fromEntries(
    ['react', 'lucide-react', 'zod'].map((name) => [name, resolve('node_modules', name)]),
  ),
  loader: { '.woff2': 'dataurl', '.svg': 'dataurl' },
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const part = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text
await writeFile(
  'preview.html',
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VibeOne · 交付原型</title><style>' +
    part('.css') +
    '</style><div id="root"></div><script>' +
    part('.js').replaceAll('</script>', '<\\/script>') +
    '</script></html>',
)
