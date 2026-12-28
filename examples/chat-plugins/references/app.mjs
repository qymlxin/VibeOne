const maxFile = 128 * 1024
const maxDraft = 32000
const extensions =
  'txt md mdx rst csv tsv json jsonc yaml yml toml xml html css scss less js jsx mjs cjs ts tsx vue svelte rs go py rb java kt swift c h cc cpp hpp cs sh sql graphql php scala dart lua ex exs'.split(
    ' ',
  )
const sensitive =
  /(?:^|[-_. ])(?:id_rsa|id_dsa|id_ed25519|credentials?|secrets?|private|passwords?|passwd|tokens?|api[-_]?key|access[-_]?key|keystore|key|pem|pfx|p12|jks|kubeconfig|netrc|env|ssh|aws)(?:$|[-_. ])/i
const generated = /^(?:node_modules|vendor|dist|target|build|venv|__pycache__|coverage)$/i
const unsafeText =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|-----BEGIN [^-\r\n]*PRIVATE KEY-----|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)\s*["']?\s*[:=]\s*["']?\S+/i
const bytes = (s) => new TextEncoder().encode(s).length

function rank(path, term) {
  if (!term) return 1
  const lower = path.toLowerCase()
  const name = lower.split('/').at(-1)
  if (name === term || lower === term) return 1
  if (name.startsWith(term)) return 2
  if (lower.startsWith(term)) return 3
  if (lower.includes(term)) return 4
  let start = 0
  for (const char of term) {
    const at = lower.indexOf(char, start)
    if (at === -1) return 0
    start = at + char.length
  }
  return 5
}

// Only names chosen in the file picker are available. Strip the picker root,
// never use a native file path. Directory previews list immediate names only.
function relative(file, folder) {
  const raw = folder ? file.webkitRelativePath : file.name
  if (
    typeof raw !== 'string' ||
    raw.length > 512 ||
    !Number.isSafeInteger(file.size) ||
    file.size < 1 ||
    file.size > maxFile
  )
    return
  const parts = raw.split('/')
  if ((folder ? parts.length < 2 : parts.length !== 1) || parts.at(-1) !== file.name) return
  for (const part of parts) {
    if (
      !part ||
      part !== part.trim() ||
      part.startsWith('.') ||
      part.endsWith('.') ||
      /[\\:\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(part) ||
      sensitive.test(part) ||
      generated.test(part)
    )
      return
  }
  if (!file.name.includes('.') || !extensions.includes(file.name.split('.').at(-1).toLowerCase()))
    return
  return (folder ? parts.slice(1) : parts).join('/')
}
const flex = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }
const line = { ...flex, justifyContent: 'space-between' }
const button = { border: '1px solid var(--border-strong)', alignSelf: 'center' }
const stack = { display: 'grid', gap: 8, minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }

export default {
  apiVersion: '0.1',
  activate({ services, commands, panels, hooks, scope }) {
    const { element: h, refresh } = services.ui
    const files = new Map()
    let closed = false,
      epoch = 0,
      reader,
      query = '',
      directory,
      selected = '',
      original = '',
      text = '',
      note = '',
      skipped = 0,
      focus = '',
      range
    function resetPreview() {
      if (reader) {
        const stale = reader
        reader = undefined
        stale.onload = stale.onerror = stale.onabort = null
        stale.abort()
      }
      selected = original = text = note = ''
      range = undefined
    }
    function clear() {
      epoch++
      resetPreview()
      files.clear()
      query = focus = ''
      directory = undefined
      skipped = 0
    }
    hooks.on('chat.commands.closed', clear)
    scope.add(() => {
      closed = true
      clear()
    })
    function choose(list, folder) {
      clear()
      if (list.length > 2048) {
        note = '项目过多，请选择不超过 2,048 项的文件夹或文件。'
        return
      }
      const seen = new Set()
      for (const file of list) {
        const path = relative(file, folder)
        if (!path) continue
        if (seen.has(path)) {
          files.delete(path)
          continue
        }
        seen.add(path)
        files.set(path, file)
      }
      skipped = list.length - files.size
      if (!files.size) note = '没有可引用的文本。请选择不超过 128 KiB 的普通 UTF-8 文本文件。'
    }
    function children(prefix) {
      const names = new Set()
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue
        const slash = path.indexOf('/', prefix.length)
        names.add(slash < 0 ? path : path.slice(0, slash + 1))
      }
      return [...names].sort(
        (a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b),
      )
    }
    function listing(entries) {
      resetPreview()
      const names = []
      let budget = 30000
      for (const path of entries.slice(0, 60)) {
        const name = path.slice(directory.length)
        budget -= bytes(name) + 1
        if (budget < 0) break
        names.push(name)
      }
      const missing = entries.length - names.length
      selected =
        '本层清单 · ' + names.length + ' 项' + (missing ? ' · 省略 ' + missing + ' 项' : '')
      original = text =
        '本层可见条目（只含名称）\n' +
        names.join('\n') +
        (missing ? '\n… 已省略 ' + missing + ' 项' : '')
    }
    function load(path) {
      if (!files.has(path)) return
      resetPreview()
      selected = path
      const task = new FileReader()
      reader = task
      function complete(ok) {
        if (reader !== task || closed) return
        task.onload = task.onerror = task.onabort = null
        reader = undefined
        try {
          if (!ok || task.result.byteLength > maxFile) throw Error()
          const raw = new TextDecoder('utf-8', { fatal: true }).decode(task.result)
          if (!raw.trim() || unsafeText.test(raw)) throw Error()
          original = text = raw.replace(/\r\n?/g, '\n')
        } catch {
          selected = ''
          note = '无法引用这份文件。请检查编码、大小和敏感内容后换一份。'
        }
        refresh()
      }
      task.onload = () => complete(true)
      task.onerror = task.onabort = () => complete(false)
      refresh()
      try {
        task.readAsArrayBuffer(files.get(path))
      } catch {
        complete(false)
      }
    }
    function issue() {
      if (reader) return '正在读取，请稍候。'
      if (!selected || !text.trim()) return '请先选择一份文本文件，并保留需要引用的文字。'
      if (unsafeText.test(text)) return '请先移除无效字符或敏感内容。'
      if (bytes(text) > maxDraft) return '片段超过 32,000 字节，请裁剪后再插入。'
      return ''
    }
    commands.register('run', () => {
      if (closed) throw Error('插件已停用。')
      const message = issue()
      if (message) throw Error(message)
      services.composer.insertText(text)
      clear()
      refresh()
    })

    panels.register('detail', () => {
      if (closed) return null
      const current = epoch
      function action(fn) {
        return (event) => {
          if (!closed && epoch === current) {
            fn(event)
            refresh()
          }
        }
      }
      const small = (s) => h('small', { style: { color: 'var(--fg-muted)' } }, s)
      function picker(folder) {
        const label = folder ? '选择文件夹' : '选择文件'
        return h(
          'label',
          {
            style: {
              ...button,
              position: 'relative',
              overflow: 'hidden',
              flex: 1,
              minWidth: 105,
              padding: '7px 9px',
              borderRadius: 8,
              textAlign: 'center',
              color: 'var(--fg)',
              fontSize: 14,
              outline: focus === label ? '2px solid var(--ring)' : undefined,
              outlineOffset: -1,
            },
          },
          label,
          h('input', {
            type: 'file',
            multiple: true,
            'aria-label': label,
            ...(folder
              ? { webkitdirectory: '' }
              : { accept: extensions.map((s) => '.' + s).join(',') }),
            style: {
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              opacity: 0,
              cursor: 'pointer',
            },
            onFocus: action(() => (focus = label)),
            onBlur: action(() => (focus = '')),
            onChange: (event) => {
              const input = event.currentTarget
              try {
                if (!closed && current === epoch && input.files?.length) choose(input.files, folder)
              } finally {
                input.value = ''
              }
              if (!closed) refresh()
            },
          }),
        )
      }
      function browse() {
        if (!files.size) return null
        const term = query.trim().toLowerCase()
        const tree = directory !== undefined
        const entries = tree ? children(directory) : [...files.keys()]
        const matches = entries
          .map((path) => ({ path, score: rank(tree ? path.slice(directory.length) : path, term) }))
          .filter((row) => row.score)
          .sort(
            (a, b) =>
              a.score - b.score ||
              Number(b.path.endsWith('/')) - Number(a.path.endsWith('/')) ||
              a.path.localeCompare(b.path),
          )
          .map((row) => row.path)
        function navigate(to) {
          directory = to
          query = ''
        }
        return h(
          'div',
          { style: stack },
          h(
            'div',
            { style: flex },
            h(
              'button',
              {
                type: 'button',
                style: button,
                onClick: action(() => navigate(tree ? undefined : '')),
              },
              tree ? '全部文件' : '浏览目录',
            ),
            tree && directory
              ? h(
                  'button',
                  {
                    type: 'button',
                    style: button,
                    onClick: action(() =>
                      navigate(directory.slice(0, directory.slice(0, -1).lastIndexOf('/') + 1)),
                    ),
                  },
                  '返回上级',
                )
              : null,
            tree
              ? h(
                  'button',
                  {
                    type: 'button',
                    disabled: !!term,
                    style: button,
                    onClick: action(() => listing(entries)),
                  },
                  '预览本层清单',
                )
              : null,
          ),
          tree
            ? small((directory || '所选文件夹') + (term ? ' · 清空筛选后可预览本层清单' : ''))
            : null,
          h('input', {
            type: 'search',
            placeholder: '搜索文件名或相对路径',
            'aria-label': '搜索相对路径',
            value: query,
            maxLength: 512,
            autoComplete: 'off',
            onChange: action((e) => (query = e.currentTarget.value)),
          }),
          h(
            'small',
            { role: 'status' },
            matches.length
              ? matches.length +
                  ' 项匹配' +
                  (matches.length > 60 ? ' · 仅显示前 60 项' : '') +
                  (skipped ? ' · 已过滤 ' + skipped + ' 项' : '')
              : '没有匹配的文件。请尝试更短的路径。',
          ),
          h(
            'div',
            { style: { maxHeight: 166, overflowY: 'auto' } },
            ...matches.slice(0, 60).map((path) => {
              if (path.endsWith('/'))
                return h(
                  'button',
                  {
                    type: 'button',
                    key: path,
                    'aria-label': '进入目录 ' + path,
                    style: { width: '100%', minHeight: 44 },
                    onClick: action(() => navigate(path)),
                  },
                  h('span', { style: { ...stack, flex: 1 } }, path.slice(directory.length)),
                  small('进入 ›'),
                )
              const parts = path.split('/'),
                name = parts.pop(),
                ext = name.split('.').at(-1).toUpperCase()
              const size = files.get(path).size
              return h(
                'button',
                {
                  type: 'button',
                  key: path,
                  'aria-label': '预览 ' + path,
                  style: { width: '100%', minHeight: 48 },
                  onClick: action(() => load(path)),
                },
                h(
                  'span',
                  {
                    'aria-hidden': true,
                    style: {
                      flex: 'none',
                      display: 'grid',
                      placeItems: 'center',
                      width: 34,
                      height: 33,
                      borderRadius: 7,
                      background: 'var(--selected)',
                      color: 'var(--selected-fg)',
                      font: '600 11px monospace',
                    },
                  },
                  ext.slice(0, 4),
                ),
                h(
                  'span',
                  { style: { ...stack, gap: 0, flex: 1 } },
                  name,
                  small(parts.join(' / ') || '所选文件'),
                ),
                small(size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KiB'),
              )
            }),
          ),
        )
      }
      function preview() {
        const heading = h(
          'div',
          { style: line },
          h('strong', { style: { fontSize: 13 } }, selected),
          h('button', { type: 'button', style: button, onClick: action(resetPreview) }, '返回列表'),
        )
        if (reader)
          return h(
            'div',
            { style: stack, 'aria-busy': true },
            heading,
            h('small', { role: 'status' }, '正在读取…'),
          )
        const error = issue()
        return h(
          'div',
          { style: stack },
          heading,
          h('textarea', {
            'aria-label': '引用预览',
            rows: 6,
            spellCheck: false,
            autoComplete: 'off',
            value: text,
            style: { fontFamily: '"JetBrains Mono", monospace', lineHeight: 1.55 },
            onChange: action((e) => {
              text = e.currentTarget.value
              range = undefined
            }),
            onSelect: action((e) => {
              const { selectionStart: start, selectionEnd: end } = e.currentTarget
              range = start < end ? [start, end] : undefined
            }),
          }),
          h(
            'div',
            { style: line },
            h(
              'button',
              {
                type: 'button',
                disabled: !range,
                style: button,
                onClick: action(() => {
                  if (range) {
                    text = text.slice(...range)
                    range = undefined
                  }
                }),
              },
              '仅保留选区',
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: text === original,
                style: button,
                onClick: action(() => {
                  text = original
                  range = undefined
                }),
              },
              '还原',
            ),
            small(bytes(text).toLocaleString('zh-CN') + ' / 32,000 字节'),
          ),
          error ? h('small', { role: 'alert', className: 'danger' }, error) : null,
        )
      }
      return h(
        'div',
        { style: stack },
        small('只读取点选的文本。插入前请移除敏感信息。'),
        h('div', { style: flex }, picker(true), picker(false)),
        note ? h('small', { className: 'danger', role: 'alert' }, note) : null,
        selected ? preview() : browse(),
      )
    })
  },
}
