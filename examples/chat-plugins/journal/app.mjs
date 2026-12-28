// Standalone App SDK module. No ambient storage or chat context is needed.
const grid = {
  display: 'grid',
  minWidth: 0,
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 9,
  overflowWrap: 'anywhere',
}
const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5 }
const flex = { flex: 1, minWidth: 0 }
const muted = { color: 'var(--fg-muted)', fontSize: 12 }
const accent = { background: 'var(--selected)', color: 'var(--selected-fg)' }
const primary = { background: 'var(--primary)', color: 'var(--primary-fg)' }
const danger = { color: 'var(--destructive)' }
const left = {
  padding: '1px 0',
  fontSize: 14,
  fontWeight: 600,
  alignSelf: 'start',
  maxWidth: '100%',
  overflowWrap: 'anywhere',
}
const card = { ...grid, borderTop: '1px solid var(--border)', padding: '9px 0 0', gap: 4 }
const button = { fontSize: 13, padding: '6px 7px', lineHeight: 1.55 }
const oneLine = { ...muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const box = { ...grid, padding: 10, background: 'var(--bg-subtle)', borderRadius: 8 }
const exact = (v, keys) =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(' ') === keys
const text = (value, max) => typeof value === 'string' && value.length <= max
const normalize = (s) => s.normalize('NFKC').toLowerCase()
const validTitle = (s) => text(s, 100) && s.trim() && !/[\r\n]/.test(s)
const common = (item) =>
  typeof item.id === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item.id) &&
  validTitle(item.title) &&
  Number.isSafeInteger(item.updated) &&
  item.updated > 0 &&
  item.updated <= 8.64e15

const capacity = 256
const pageSize = 8
const kinds = { note: '笔记', snippet: '片段', table: '表格' }
const plain = (item) =>
  item.kind === 'table' ? item.body.map((row) => row.join('\t')).join('\n') : item.body
function tableValid(rows) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 41 || !Array.isArray(rows[0]))
    return false
  const width = rows[0].length
  return (
    width >= 1 &&
    width <= 8 &&
    rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === width &&
        row.every((value) => text(value, 400) && !/[\r\n\t]/.test(value)),
    ) &&
    rows[0].every((value) => value.trim()) &&
    rows.slice(1).some((row) => row.some((value) => value.trim()))
  )
}
function valid(item) {
  return (
    exact(item, 'body favorite id kind title updated') &&
    common(item) &&
    typeof item.favorite === 'boolean' &&
    typeof item.kind === 'string' &&
    Object.hasOwn(kinds, item.kind) &&
    (item.kind === 'table' ? tableValid(item.body) : text(item.body, 64000) && !!item.body.trim())
  )
}

function decode(snapshot) {
  if (snapshot?.revision === null && snapshot.value === null) return []
  const data = snapshot?.value
  if (
    typeof snapshot?.revision !== 'string' ||
    !snapshot.revision ||
    !exact(data, 'items version') ||
    data.version !== 1 ||
    !Array.isArray(data.items) ||
    data.items.length > capacity ||
    !data.items.every(valid) ||
    new Set(data.items.map((item) => item.id)).size !== data.items.length
  )
    throw Error('schema')
  return data.items
}
export default {
  apiVersion: '0.1',
  activate({ services, commands, panels, hooks, scope }) {
    const { element: h, refresh, openPanel } = services.ui
    const { request } = services.workbench
    let session,
      disposed = false
    const active = (state) => !disposed && session === state
    function clear() {
      if (session) {
        session.items = []
        session.query = ''
        session.copy = session.draft = session.initial = session.confirm = undefined
        session = undefined
      }
    }
    hooks.on('chat.commands.closed', clear)
    scope.add(() => {
      disposed = true
      clear()
    })
    commands.register('run', () => {
      if (disposed) throw Error('插件已停用。')
      clear()
      session = { items: [], query: '', filter: 'all', due: 'all', page: 0, ready: false }
      openPanel('detail', {})
      void load(session)
    })
    async function load(s) {
      if (!active(s) || s.busy) return
      s.busy = '正在读取本地记录…'
      s.error = s.message = ''
      refresh()
      try {
        const snapshot = await request('storage.read')
        if (!active(s)) return
        s.items = decode(snapshot)
        s.revision = snapshot.revision
        s.ready = true
        s.conflict = false
        s.page = 0
        if (s.draft) {
          s.draft.id = crypto.randomUUID()
          if (s.draft.title.length <= 96) s.draft.title += '（副本）'
          s.initial = undefined
          s.message = '已载入最新记录。当前副本尚未保存。'
        }
      } catch (error) {
        if (active(s))
          s.error =
            error?.message === 'schema'
              ? '本地记录格式不兼容，请核对插件版本。'
              : '本机存储不可用，请检查浏览器后重试。'
      } finally {
        if (active(s)) {
          s.busy = ''
          refresh()
        }
      }
    }
    async function save(s, items, message = '已保存到本机。') {
      if (!active(s) || !s.ready || s.busy || s.conflict) return
      s.error = s.message = ''
      if (items.length > capacity) {
        s.error = '记录已满，请先移除不再需要的内容。'
        refresh()
        return
      }
      if (!items.every(valid)) {
        s.error = '请检查填写的内容。'
        refresh()
        return
      }
      const value = { version: 1, items }
      const raw = JSON.stringify(value)
      if (new TextEncoder().encode(raw).length > 512 * 1024) {
        s.error = '本应用最多保存 512 KiB，请精简内容后重试。'
        refresh()
        return
      }
      s.busy = '正在保存…'
      refresh()
      try {
        const result = await request('storage.write', { expected: s.revision, value })
        if (!active(s)) return
        // Retire the draft only after the store acknowledges the reviewed bytes.
        if (result?.revision === s.revision || JSON.stringify(result?.value) !== raw)
          throw Error('receipt')
        s.items = decode(result)
        s.revision = result.revision
        s.draft = s.initial = undefined
        s.message = message
        s.page = 0
      } catch (error) {
        if (!active(s)) return
        s.conflict = typeof error?.message === 'string' && error.message.startsWith('其他窗口')
        s.error = s.conflict
          ? '其他窗口已修改记录，本次未覆盖。'
          : '保存失败，请检查存储空间后重试。'
      } finally {
        if (active(s)) {
          s.busy = ''
          refresh()
        }
      }
    }
    panels.register('detail', () => {
      const s = session
      if (!s || disposed) return null
      const act = (fn) => (event) => {
        if (!active(s) || s.busy) return
        fn(event)
        if (active(s)) refresh()
      }
      const wrap = (style, ...children) => h('div', { style }, ...children)
      const small = (label, style) => h('small', { style: { ...muted, ...style } }, label)
      const btn = (label, fn, style = {}, props = {}) =>
        h(
          'button',
          {
            type: 'button',
            style: { ...button, ...style },
            ...props,
            disabled: !!s.busy || !!props.disabled,
            onClick: act(fn),
          },
          label,
        )
      const field = (name, tag, props) =>
        h(
          'label',
          { style: { ...grid, gap: 3 } },
          name,
          h(tag, { 'aria-label': name, autoComplete: 'off', disabled: !!s.busy, ...props }),
        )
      function reset() {
        s.copy = s.draft = s.initial = s.confirm = undefined
        s.message = s.error = ''
      }
      function edit(item) {
        reset()
        s.initial = item
        s.draft = structuredClone(item)
      }
      function ask(question, run) {
        s.confirm = { question, run }
      }
      function confirm() {
        const prompt = s.confirm
        return h(
          'section',
          { role: 'group', 'aria-label': prompt.question, style: box },
          h('strong', null, prompt.question),
          wrap(
            row,
            btn(
              '取消',
              () => {
                s.confirm = undefined
              },
              {},
              { autoFocus: true },
            ),
            btn(
              '确认',
              () => {
                s.confirm = undefined
                prompt.run()
              },
              danger,
            ),
          ),
        )
      }
      function controls(submit, title) {
        const remove = s.initial && s.initial.updated
        return wrap(
          grid,
          small('关闭面板会丢弃未保存的修改。'),
          wrap(
            row,
            remove
              ? btn(
                  '删除',
                  () =>
                    ask('删除这条记录？', () =>
                      save(
                        s,
                        s.items.filter((x) => x.id !== s.draft.id),
                        '记录已删除。',
                      ),
                    ),
                  danger,
                  { disabled: s.conflict },
                )
              : null,
            wrap(flex),
            btn('返回列表', () => {
              if (JSON.stringify(s.draft) === JSON.stringify(s.initial)) reset()
              else ask('放弃本次修改？', reset)
            }),
            btn(title, submit, primary, { disabled: s.conflict }),
          ),
        )
      }
      function apply(draft) {
        const next = { ...draft, title: draft.title.trim(), updated: Date.now() }
        void save(s, [next, ...s.items.filter((x) => x.id !== next.id)])
      }
      function manual(item) {
        s.copy = item
        s.message = s.error = ''
      }
      function preview() {
        return wrap(
          grid,
          h('strong', null, s.copy.title),
          h('textarea', {
            'aria-label': '可复制文本',
            readOnly: true,
            rows: 7,
            value: plain(s.copy),
            autoFocus: true,
            onFocus: (e) => e.currentTarget.select(),
            style: { userSelect: 'all' },
          }),
          small('按 ⌘/Ctrl C 或使用系统复制。请核对后以纯文本粘贴。'),
          btn('返回列表', reset),
        )
      }
      function reload() {
        return btn(s.draft ? '载入最新并保留副本' : '重新载入', () => void load(s), accent)
      }
      const message = s.busy || s.error || s.message
      const notice =
        message || s.conflict
          ? h(
              'div',
              {
                role: s.error ? 'alert' : 'status',
                style: { ...box, ...(s.error ? danger : null) },
              },
              message,
              s.conflict ? reload() : null,
            )
          : null
      if (!s.ready) return wrap(grid, notice, s.error ? btn('重试读取', () => void load(s)) : null)
      if (s.conflict && !s.draft) return wrap(grid, notice)
      function pages(total) {
        const max = Math.max(1, Math.ceil(total / pageSize))
        if (max === 1) return null
        return wrap(
          row,
          btn('上一页', () => s.page--, {}, { disabled: s.page <= 0 }),
          small(s.page + 1 + ' / ' + max),
          btn('下一页', () => s.page++, {}, { disabled: s.page >= max - 1 }),
        )
      }
      function options(filters) {
        return wrap(
          row,
          ...Object.entries(filters).map(([id, label]) =>
            btn(
              label,
              () => {
                s.filter = id
                s.page = 0
              },
              s.filter === id ? accent : {},
              { key: id, 'aria-pressed': s.filter === id },
            ),
          ),
        )
      }
      function search(label, placeholder) {
        return h('input', {
          type: 'search',
          'aria-label': label,
          placeholder,
          autoComplete: 'off',
          style: { ...flex, width: 'auto' },
          autoFocus: true,
          value: s.query,
          maxLength: 128,
          disabled: !!s.busy,
          onChange: act((e) => {
            s.query = e.currentTarget.value
            s.page = 0
          }),
        })
      }

      function compose(kind) {
        edit({
          id: crypto.randomUUID(),
          title: '',
          body:
            kind === 'table'
              ? [
                  ['项目', '说明'],
                  ['', ''],
                ]
              : '',
          kind,
          favorite: false,
          updated: 0,
        })
      }
      function table(rows) {
        const width = rows[0].length
        const style = { padding: 5, border: '1px solid var(--border)', minWidth: 100 }
        const cell = (i, j) =>
          h('input', {
            'aria-label': i ? '第 ' + i + ' 行第 ' + (j + 1) + ' 列' : '第 ' + (j + 1) + ' 列标题',
            value: rows[i][j],
            maxLength: 400,
            autoComplete: 'off',
            disabled: !!s.busy,
            style: { fontWeight: i ? 400 : 600, padding: '7px 8px' },
            onChange: act((e) => {
              rows[i][j] = e.currentTarget.value
              s.message = ''
            }),
          })
        function drop(label, filled, remove) {
          if (filled) ask('移除有内容的' + label + '？', remove)
          else remove()
        }
        const heading = h(
          'tr',
          null,
          h(
            'th',
            {
              scope: 'col',
              style: {
                ...muted,
                position: 'sticky',
                left: 0,
                zIndex: 1,
                background: 'var(--popover)',
              },
            },
            '行',
          ),
          ...rows[0].map((_, j) => {
            const label = '第 ' + (j + 1) + ' 列'
            return h(
              'th',
              { key: j, scope: 'col', style },
              cell(0, j),
              btn(
                '删列',
                () =>
                  drop(
                    label,
                    rows.some((r) => r[j]),
                    () => rows.forEach((r) => r.splice(j, 1)),
                  ),
                muted,
                { 'aria-label': '移除' + label, disabled: width <= 1 },
              ),
            )
          }),
        )
        const body = rows.slice(1).map((row, index) => {
          const i = index + 1
          const label = '第 ' + i + ' 行'
          return h(
            'tr',
            { key: i },
            h(
              'th',
              {
                scope: 'row',
                style: {
                  ...style,
                  minWidth: 56,
                  position: 'sticky',
                  left: 0,
                  background: 'var(--popover)',
                },
              },
              small(i, { display: 'block' }),
              btn('移除', () => drop(label, row.some(Boolean), () => rows.splice(i, 1)), muted, {
                'aria-label': '移除' + label,
                disabled: rows.length <= 2,
              }),
            ),
            ...row.map((_, j) => h('td', { key: j, style }, cell(i, j))),
          )
        })
        return wrap(
          grid,
          wrap(
            row,
            btn('添加行', () => rows.push(Array(width).fill('')), accent, {
              disabled: rows.length >= 41,
            }),
            btn(
              '添加列',
              () => rows.forEach((r, i) => r.push(i ? '' : '列 ' + (width + 1))),
              accent,
              { disabled: width >= 8 },
            ),
            small(rows.length - 1 + ' / 40 行 · ' + width + ' / 8 列'),
          ),
          h(
            'div',
            {
              role: 'region',
              tabIndex: 0,
              'aria-label': '表格编辑区域',
              style: {
                overflow: 'auto',
                maxHeight: '34dvh',
                borderRadius: 6,
                scrollPaddingTop: 86,
                scrollPaddingLeft: 58,
              },
            },
            h(
              'table',
              { 'aria-label': '表格内容', style: { borderCollapse: 'collapse', width: '100%' } },
              h(
                'thead',
                { style: { position: 'sticky', top: 0, zIndex: 2, background: 'var(--popover)' } },
                heading,
              ),
              h('tbody', null, ...body),
            ),
          ),
          small('填写列标题和至少一个数据格。每格 400 字符以内。'),
        )
      }
      function editor() {
        const item = s.draft
        const submit = () => {
          if (!validTitle(item.title)) s.error = '请填写标题。'
          else if (item.kind === 'table' && !tableValid(item.body))
            s.error = '请填写列标题和至少一个数据格。'
          else if (item.kind !== 'table' && !item.body.trim()) s.error = '请填写正文。'
          else apply(item)
        }
        return wrap(
          grid,
          h('strong', null, (item.updated ? '编辑' : '新建') + kinds[item.kind]),
          field('标题', 'input', {
            value: item.title,
            maxLength: 100,
            autoFocus: true,
            onChange: act((e) => {
              item.title = e.currentTarget.value
              s.message = ''
            }),
          }),
          item.kind === 'table'
            ? table(item.body)
            : field('正文', 'textarea', {
                value: item.body,
                rows: 7,
                maxLength: 64000,
                spellCheck: false,
                style: item.kind === 'snippet' ? { fontFamily: 'JetBrains Mono,monospace' } : {},
                onChange: act((e) => {
                  item.body = e.currentTarget.value
                  s.message = ''
                }),
              }),
          h(
            'label',
            { style: { ...row, flexDirection: 'row' } },
            h('input', {
              type: 'checkbox',
              checked: item.favorite,
              disabled: !!s.busy,
              onChange: act((e) => {
                item.favorite = e.currentTarget.checked
              }),
            }),
            '加入收藏',
          ),
          controls(submit, '保存记录'),
        )
      }
      function line(item) {
        const star = item.favorite ? '取消收藏' : '收藏'
        const date = new Date(item.updated)
        const summary = (
          item.kind === 'table'
            ? item.body[0].length +
              ' 列 · ' +
              (item.body.length - 1) +
              ' 行 · ' +
              item.body[0].join('、')
            : plain(item)
        )
          .replace(/\s+/g, ' ')
          .slice(0, 160)
        const toggle = () =>
          save(
            s,
            s.items.map((v) => (v.id === item.id ? { ...v, favorite: !v.favorite } : v)),
            item.favorite ? '已取消收藏。' : '已加入收藏。',
          )
        return h(
          'article',
          { key: item.id, style: card },
          btn(item.title, () => edit(item), left, { 'aria-label': '编辑 ' + item.title }),
          small(summary, oneLine),
          wrap(
            row,
            small(kinds[item.kind], { ...accent, padding: '2px 7px', borderRadius: 5 }),
            small(date.getMonth() + 1 + ' 月 ' + date.getDate() + ' 日', flex),
            btn('手动复制', () => manual(item), {}, { 'aria-label': '手动复制 ' + item.title }),
            btn(star, toggle, item.favorite ? accent : {}, {
              'aria-label': star + ' ' + item.title,
            }),
          ),
        )
      }
      function list() {
        const terms = normalize(s.query).trim().split(/\s+/)
        const matches = s.items
          .filter((item) => {
            if (
              s.filter !== 'all' &&
              (s.filter === 'favorite' ? !item.favorite : item.kind !== s.filter)
            )
              return false
            const content = normalize(item.title + '\n' + plain(item))
            return terms.every((word) => content.includes(word))
          })
          .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updated - a.updated)
        const start = s.page * pageSize
        return wrap(
          grid,
          small('仅保存在当前浏览器、账号和项目。请勿记录敏感信息。'),
          wrap(row, search('搜索记录', '搜索标题、内容和表格…')),
          options({ all: '全部', ...kinds, favorite: '收藏' }),
          wrap(
            row,
            ...Object.entries(kinds).map(([kind, label]) =>
              btn('新建' + label, () => compose(kind), kind === 'note' ? primary : {}, {
                key: kind,
              }),
            ),
          ),
          !s.items.length
            ? small('还没有记录。新建一条笔记开始。')
            : !matches.length
              ? small('没有匹配的记录。')
              : null,
          ...matches.slice(start, start + pageSize).map(line),
          pages(matches.length),
        )
      }

      return wrap(
        grid,
        notice,
        s.confirm ? confirm() : s.copy ? preview() : s.draft ? editor() : list(),
      )
    })
  },
}
