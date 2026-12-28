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

const capacity = 300
const pageSize = 12
const stages = { todo: '待处理', doing: '进行中', done: '完成' }
const actions = {
  todo: ['开始处理', 'doing'],
  doing: ['标为完成', 'done'],
  done: ['重新打开', 'todo'],
}
const dates = {
  all: '所有日期',
  late: '已逾期',
  today: '今天截止',
  future: '未来截止',
  none: '无日期',
}
function validDate(value) {
  if (value === '') return true
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
function valid(item) {
  return (
    exact(item, 'body due id status title updated') &&
    common(item) &&
    typeof item.status === 'string' &&
    Object.hasOwn(stages, item.status) &&
    text(item.body, 16000) &&
    validDate(item.due)
  )
}
function localDay() {
  const date = new Date()
  const two = (n) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate())
}
function bucket(item, today) {
  if (!item.due) return 'none'
  if (item.status === 'done') return 'closed'
  return item.due < today ? 'late' : item.due === today ? 'today' : 'future'
}
function plain(item) {
  return [
    '[' + stages[item.status] + '] ' + item.title,
    item.due && '截止日期 ' + item.due,
    item.body,
  ]
    .filter(Boolean)
    .join('\n')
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

      const today = localDay()
      const choices = (values) =>
        Object.entries(values).map(([key, label]) => h('option', { key, value: key }, label))
      function editor() {
        const item = s.draft
        const submit = () => {
          if (!validTitle(item.title)) s.error = '请填写标题。'
          else if (!validDate(item.due)) s.error = '请核对截止日期。'
          else apply(item)
        }
        return wrap(
          grid,
          h('strong', null, item.updated ? '编辑事项' : '新建事项'),
          field('标题', 'input', {
            value: item.title,
            maxLength: 100,
            autoFocus: true,
            onChange: act((e) => {
              item.title = e.currentTarget.value
              s.message = ''
            }),
          }),
          field('说明', 'textarea', {
            value: item.body,
            rows: 4,
            maxLength: 16000,
            onChange: act((e) => {
              item.body = e.currentTarget.value
              s.message = ''
            }),
          }),
          h(
            'label',
            { style: { ...grid, gap: 3 } },
            '状态',
            h(
              'select',
              {
                'aria-label': '状态',
                value: item.status,
                disabled: !!s.busy,
                onChange: act((e) => {
                  item.status = e.currentTarget.value
                  s.message = ''
                }),
              },
              ...choices(stages),
            ),
          ),
          field('截止日期', 'input', {
            type: 'date',
            value: item.due,
            min: '1000-01-01',
            max: '9999-12-31',
            style: { maxWidth: '100%' },
            onChange: act((e) => {
              item.due = e.currentTarget.value
              s.message = ''
            }),
          }),
          controls(submit, '保存事项'),
        )
      }
      function line(item) {
        const [action, target] = actions[item.status]
        const move = () =>
          save(
            s,
            s.items.map((v) =>
              v.id === item.id ? { ...v, status: target, updated: Date.now() } : v,
            ),
            '已移至' + stages[target] + '。',
          )
        const bucketName = bucket(item, today)
        const label =
          bucketName === 'late' ? '已逾期 · ' : bucketName === 'today' ? '今天截止 · ' : ''
        const date = item.due.startsWith(today.slice(0, 5))
          ? item.due.slice(5).replace('-', '/')
          : item.due
        const style =
          bucketName === 'late'
            ? danger
            : bucketName === 'today'
              ? { color: 'var(--selected-fg)' }
              : {}
        return h(
          'article',
          { key: item.id, style: card },
          btn(item.title, () => edit(item), left, { 'aria-label': '编辑 ' + item.title }),
          item.body && small(item.body.replace(/\s+/g, ' ').slice(0, 160), oneLine),
          wrap(
            row,
            item.due
              ? h(
                  'time',
                  {
                    dateTime: item.due,
                    title: item.due,
                    style: { ...muted, ...style, marginRight: 'auto', whiteSpace: 'nowrap' },
                  },
                  label + date,
                )
              : small('无日期', flex),
            wrap(
              { ...row, marginLeft: 'auto' },
              btn('手动复制', () => manual(item), {}, { 'aria-label': '手动复制 ' + item.title }),
              btn(action, move, accent, { 'aria-label': action + ' ' + item.title }),
            ),
          ),
        )
      }
      function list() {
        const terms = normalize(s.query).trim().split(/\s+/)
        const matches = s.items.filter((item) => {
          if (s.filter !== 'all' && s.filter !== item.status) return false
          if (s.due !== 'all' && s.due !== bucket(item, today)) return false
          const body = normalize(item.title + '\n' + item.body)
          return terms.every((word) => body.includes(word))
        })
        const groups = Object.entries(stages).map(([id, label]) => {
          const items = matches
            .filter((item) => item.status === id)
            .sort(
              (a, b) =>
                (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99', 'en') ||
                b.updated - a.updated,
            )
          return { id, label, items }
        })
        let offset = s.page * pageSize
        const views = groups.map(({ id, label, items }) => {
          const visible = items.slice(Math.max(0, offset), Math.max(0, offset + pageSize))
          offset -= items.length
          if (!visible.length) return null
          return h(
            'section',
            { key: id, 'aria-label': label + '事项', style: grid },
            h('h3', { style: { fontSize: 13, marginTop: 6 } }, label + ' · ' + items.length),
            ...visible.map(line),
          )
        })
        return wrap(
          grid,
          small('仅记录本机事项，不会触发执行或通知。'),
          wrap(
            row,
            search('搜索事项', '搜索标题与说明…'),
            btn(
              '新建事项',
              () =>
                edit({
                  id: crypto.randomUUID(),
                  title: '',
                  body: '',
                  updated: 0,
                  due: '',
                  status: s.filter === 'all' ? 'todo' : s.filter,
                }),
              primary,
            ),
          ),
          options({ all: '全部', ...stages }),
          h(
            'select',
            {
              'aria-label': '筛选截止日期',
              value: s.due,
              disabled: !!s.busy,
              onChange: act((e) => {
                s.due = e.currentTarget.value
                s.page = 0
              }),
            },
            ...choices(dates),
          ),
          !s.items.length
            ? small('还没有事项。新建一项开始。')
            : !matches.length
              ? small('没有匹配的事项。')
              : null,
          ...views,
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
