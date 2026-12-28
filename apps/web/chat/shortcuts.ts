import type { Bundle } from './catalog.ts'
import { bytes, match, type Trigger } from './host.ts'

export type Shortcut = {
  bundle: Bundle
  // Keep the draft in the composer. The App receives only its write service.
  prepare: (chunk: string) => () => void
}

export function draftApps(packages: Bundle[], trigger: Trigger) {
  const enabled = packages.filter((b) => b.manifest.permissions[0] === 'composer.write')
  const alias = (b: Bundle) => b.manifest.id.split('.').at(-1)!
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const b of enabled) {
    if (names.has(alias(b))) duplicates.add(alias(b))
    names.add(alias(b))
  }
  return enabled
    .filter(({ manifest: m }) =>
      match([m.name, m.id, ...m.commands.map((c) => c.title)].join(' '), trigger.query),
    )
    .map((bundle) => ({
      label: bundle.manifest.name,
      detail: trigger.kind + (duplicates.has(alias(bundle)) ? bundle.manifest.id : alias(bundle)),
      text: '',
      app: bundle,
    }))
}

export function replaceToken(source: string, token: Trigger, chunk: string) {
  if (!chunk.trim() || token.from < 0 || token.to < token.from || token.to > source.length)
    throw Error('未找到可插入的内容。')
  const text = source.slice(0, token.from) + chunk + source.slice(token.to)
  if (bytes(text) > 32000 || text.includes('\0'))
    throw Error('合并草稿超过 32,000 字节或含无效字符，请缩短或修改正文。')
  return { text, position: token.from + chunk.length }
}
