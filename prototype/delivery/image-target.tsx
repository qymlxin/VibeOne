import { Box, CornerDownLeft } from 'lucide-react'
import { useId } from 'react'
import './image-target.css'

export type ImageTarget = {
  package: string
  namespace: string
  deployment: string
  container: string
  repository: string
  uid: string
}
export function toDigest(value: string, target: ImageTarget) {
  const input = value.trim()
  const pkg = 'pkg:oci/' + target.package + '@sha256'
  const prefix = target.repository + '@'
  const digest =
    input.startsWith(pkg) && /^%3[aA]/.test(input.slice(pkg.length))
      ? input.slice(pkg.length).replace(/^%3[aA]/, 'sha256:')
      : input.startsWith(prefix)
        ? input.slice(prefix.length)
        : input
  return /^sha256:[a-f0-9]{64}$/.test(digest) ? digest : undefined
}
export function fallbackIssue(target: ImageTarget, artifact: string, entry: string) {
  const original = toDigest(artifact, target)
  if (!original) return '当前构建与此镜像目标不符，请核对构建策略。'
  if (!entry.trim()) return '输入线上运行的 sha256 摘要、同仓库完整引用或同包制品编号。'
  const candidate = toDigest(entry, target)
  if (!candidate) return '请核对仓库、包名和 64 位十六进制摘要，不能使用标签。'
  if (original === candidate) return '回退镜像不能与本次发布相同。'
  return ''
}
export function ImageDestination({ target, artifact }: { target: ImageTarget; artifact: string }) {
  const digest = toDigest(artifact, target)
  return (
    <section className="image-target" aria-label="镜像目标">
      <header>
        <Box size={16} aria-hidden />
        <strong>
          {target.namespace} / {target.deployment}
        </strong>
        <span>容器 · {target.container}</span>
      </header>
      <details>
        <summary>完整镜像引用 {digest && <code>{digest.slice(0, 19)}…</code>}</summary>
        <code>{digest ? target.repository + '@' + digest : artifact}</code>
        <code>UID · {target.uid}</code>
      </details>
    </section>
  )
}
export function FallbackInput({
  target,
  artifact,
  entry,
  change,
  recent,
}: {
  target: ImageTarget
  artifact: string
  entry: string
  change: (s: string) => void
  recent?: string
}) {
  const id = useId()
  const issue = fallbackIssue(target, artifact, entry)
  const blocked = !!entry.trim() && !!issue
  return (
    <div className="image-fallback">
      <div>
        <label htmlFor={id}>回退镜像</label>
        {recent && !fallbackIssue(target, artifact, recent) && (
          <button className="link" type="button" onClick={() => change(recent)}>
            <CornerDownLeft size={14} aria-hidden />
            使用已检查版本
          </button>
        )}
      </div>
      <textarea
        id={id}
        aria-describedby={id + '-hint'}
        aria-invalid={blocked}
        name="fallback"
        required
        rows={3}
        maxLength={360}
        placeholder="sha256:…"
        value={entry}
        onChange={(e) => change(e.target.value)}
      />
      <span role="status" className={blocked ? 'bad' : ''} id={id + '-hint'}>
        {issue || '摘要有效。下发前仍需核对线上镜像。'}
      </span>
    </div>
  )
}
