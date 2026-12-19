import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import {
  browserNotices,
  checkBrowserNotices,
  inlineNotices,
  contributingInputs,
} from '../../scripts/browser-notices.ts'
import { writeFile } from 'node:fs/promises'

async function bundle(entryPoint, title, restricted) {
  const { outputFiles, metafile } = await build({
    metafile: true,
    entryPoints: [entryPoint],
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
  const part = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text.replace(/\r\n?/g, '\n')
  const notices = browserNotices(contributingInputs(metafile))
  checkBrowserNotices(notices)
  console.info(entryPoint, 'third-party packages:', notices.length)
  const css = part('.css')
  const js = part('.js')
  if (/<\/style/i.test(css) || /<\/script/i.test(js)) throw Error('Unexpected embedded end tag')
  const pin = (text) => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'"
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "connect-src 'none'",
    'script-src ' + pin(js),
    'style-src ' + pin(css),
    'img-src data:',
    'font-src data:',
  ].join('; ')
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    (restricted ? '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' : '') +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>VibeOne · ' +
    title +
    '</title><style>' +
    css +
    '</style>' +
    inlineNotices(notices) +
    '</head><body><div id="root"></div><script>' +
    js +
    '</script></body></html>'
  )
}
await writeFile('preview.html', await bundle('study.jsx', '交付原型', false))
await writeFile('install.html', await bundle('install.jsx', '私有部署', true))
