import React from 'react'

// Each destination must be installed and enabled, and will read the path anew
// through its own grant. No file bytes or authority move with the selection.
export function FileActions({ open, enabled, path, recent }) {
  const image = /\.(?:png|jpe?g|gif|webp)$/i.test(path)
  const options = image
    ? [['image', '图片', '预览图片']]
    : recent?.binary
      ? []
      : [
          ...(/\.(md|mdx|markdown|html?|svg)$/i.test(path) ? [['reader', '阅读', '阅读文档']] : []),
          ['editor', '编辑'],
          ['compare', '快照'],
          ['fileops', '操作'],
          ['tasks', '记录'],
        ]
  const targets = options.filter(([id]) => enabled.includes(id))
  if (!targets.length) return null
  return (
    <div className={recent ? 'recent-actions' : 'file-actions'}>
      {recent && <span title={path}>最近读取 · {path}</span>}
      {targets.map(([id, label, action = label]) => (
        <button key={id} aria-label={action + ' ' + path} onClick={() => open(id, path)}>
          {label}
        </button>
      ))}
    </div>
  )
}
