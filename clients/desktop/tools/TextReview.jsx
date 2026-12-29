import React, { lazy, Suspense, useState } from 'react'

const Diff = lazy(() =>
  import('vibeone-plugins/changes/src/PierreCode.jsx').then(({ PierreDiff }) => ({
    default: PierreDiff,
  })),
)

const limit = (text) => text.length > 40000 || text.split('\n', 1001).length > 1000

// Failure in an optional renderer must not unmount a tab with unsaved edits.
class DiffBoundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <>
        <p role="status">差异视图暂不可用，已显示完整文本。</p>
        {this.props.fallback}
      </>
    )
  }
}

function Plain({ pair, labels }) {
  return [
    [labels[0], pair.snapshot],
    [labels[1], pair.original],
  ]
    .filter(([, text]) => typeof text === 'string')
    .map(([label, text]) => (
      <div key={label} className="plain-review">
        <small>
          {label} · {new TextEncoder().encode(text).length} B ·{' '}
          {text.endsWith('\n') ? '末尾有换行' : '末尾无换行'}
        </small>
        <pre tabIndex={0}>{text.replaceAll('\r', '␍') || '（空文件）'}</pre>
      </div>
    ))
}

export function Comparison({ pair, labels = ['快照', '当前文件'] }) {
  const { original = '', snapshot = '', item } = pair
  const [raw, toggle] = useState(false)
  if (pair.original === pair.snapshot) return <p role="status">快照与当前文件完全一致。</p>
  // Large generated files and newline-only edits need a bounded, unambiguous preview.
  const basic =
    limit(original) ||
    limit(snapshot) ||
    original.replace(/[\r\n]/g, '') === snapshot.replace(/[\r\n]/g, '')
  const plain = <Plain pair={pair} labels={labels} />
  return (
    <>
      <div className="path-line">
        <small>
          {labels[0]} → {labels[1]}
        </small>
        {!basic && (
          <button onClick={() => toggle(!raw)}>{raw ? '查看差异' : '查看完整文本'}</button>
        )}
      </div>
      {basic || raw ? (
        plain
      ) : (
        <DiffBoundary fallback={plain}>
          <Suspense fallback={<p role="status">正在加载差异…</p>}>
            <Diff path={item.path} oldText={pair.snapshot} newText={pair.original} />
          </Suspense>
        </DiffBoundary>
      )}
    </>
  )
}
