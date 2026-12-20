import { IterationLink } from '../../apps/web/src/iteration-link.tsx'
import { useState } from 'react'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import '../../apps/web/src/form-frame.css'
import { IterationIndex, IterationDetail } from '../../apps/web/src/iteration-view.tsx'
const today = '2026-12-19'
const rows = [
  ['VO-129', '交易清单批量导出', '林知夏', 'definition', '2026-12-18', ['questions']],
  ['VO-128', '支持收货地址异常纠正', '陈舟', 'development', '2026-12-20', []],
  ['VO-127', '配送范围内自动推荐可用门店', '顾星辰', 'release', '2026-12-23', ['release']],
  ['VO-126', '订单包裹物流轨迹优化', '林知夏', 'acceptance', '2026-12-23', []],
  ['VO-125', '修复退款后优惠券未返还的问题', '苏楠', 'done', '2026-12-12', []],
  ['VO-123', '采购单补充变更历史', '陈舟', 'done', '2026-12-19', []],
].map(([id, title, ownerName, stage, due, risks], i) => ({
  id,
  title,
  version: 3,
  priority: Math.min(i, 3),
  owner: ownerName,
  ownerName,
  stage,
  due,
  risks,
  late: i === 0,
}))
const candidates = Array.from({ length: 23 }, (_, i) => ({
  ...rows[1],
  id: 'VO-' + (90 + i),
  title: '补充跨渠道发货凭证 ' + (i + 1),
}))
function useBacklog(q, offset) {
  const found = candidates.filter((r) => (r.title + r.id).includes(q))
  return {
    data: { items: found.slice(offset, offset + 20), total: found.length, offset },
    reload() {},
  }
}
const active = {
  id: 'this',
  version: 1,
  name: '订单体验 · 第 12 期',
  goal: '完成从下单到签收的全链路验证，减少异常订单的人工处理。',
  start: '2026-12-12',
  end: '2026-12-25',
  items: rows,
  status: 'open',
}
const target = {
  id: 'next',
  version: 2,
  name: '商户中心 · 第 13 期',
  goal: '打通多端订单来源和数据对账流程。',
  start: '2026-12-26',
  end: '2027-01-08',
  items: [],
  status: 'open',
}
const previous = {
  id: 'old',
  version: 4,
  status: 'closed',
  name: '支付链路 · 第 11 期',
  goal: '追踪退款流程。',
  start: '2026-11-28',
  end: '2026-12-11',
  items: rows.slice(3),
  closed: {
    by: { name: '林知夏' },
    at: '2026-12-11T09:45:16.000Z',
    reason: '遗留物流轨迹优化转下期。',
    destination: active,
  },
}
function summary(plan) {
  return {
    ...plan,
    total: plan.items.length,
    delivered: plan.items.filter((r) => r.stage === 'done').length,
  }
}
function StudyEditor({ title, submit, close, send, children, disabled, Modal }) {
  const [error, setError] = useState('')
  const fields = useFormFocus(error)
  return (
    <Modal title={title} close={close}>
      <form
        className="form-frame"
        onSubmit={async (e) => {
          e.preventDefault()
          if (disabled) return
          try {
            await send(new FormData(e.currentTarget), 'save', 'request')
            close()
          } catch (e) {
            setError(e.message)
          }
        }}
      >
        <div ref={fields} className="form-fields">
          <fieldset>{children}</fieldset>
          {error && (
            <p className="it-danger" tabIndex={-1} data-submit-error role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={close}>
            取消
          </button>
          <span style={{ flex: 1 }} />
          <button type="submit" className="primary" disabled={disabled}>
            {submit}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
export function IterationStudy({ Modal }) {
  const [Form] = useState(() => (props) => <StudyEditor {...props} Modal={Modal} />)
  const [set, write] = useState([active, target, previous])
  const [id, go] = useState('')
  const [mode, change] = useState('default')
  const [output, show] = useState('')
  const [failOnce, fail] = useState(false)
  const [dark, toggle] = useState(false)
  const history = id === 'history'
  const content =
    mode === 'empty'
      ? []
      : mode === 'long'
        ? [
            {
              ...active,
              name: 'Q'.repeat(78),
              goal: '项目'.repeat(292),
              items: rows.map((x) => ({ ...x, title: 'L'.repeat(177), ownerName: 'N'.repeat(92) })),
            },
          ]
        : mode === 'expired'
          ? [{ ...active, end: '2026-12-18' }, target]
          : set
  const live = content.filter((x) => !x.closed)
  const archived = content.filter((x) => !!x.closed)
  const plan = content.find((x) => x.id === id)
  const list = history ? archived : live
  const targets = live.filter((x) => x.id !== id).map(summary)
  const data = {
    items: list.map(summary),
    total: list.length,
    offset: 0,
    today,
    openCount: live.length,
    closedCount: archived.length,
  }
  const props = {
    Form,
    useBacklog,
    stale: mode === 'stale',
    editable: mode !== 'viewer',
    reload() {
      change('default')
    },
    visit(page, id, tab) {
      if (page === 'work') show(id + ' / ' + tab)
      else go(id ?? '')
    },
    async commit(c) {
      if (failOnce) {
        fail(false)
        throw Error('内容已更新，请刷新并核对后重试')
      }
      const key = c.id ?? 'local-' + set.length
      if (c.type === 'iteration.create')
        write([...set, { ...c.value, id: key, version: 1, items: [], status: 'open' }])
      else
        write(
          set.map((x) => {
            const moving =
              c.type === 'iteration.close'
                ? plan.items.filter((i) => i.stage !== 'done')
                : c.type === 'iteration.move'
                  ? plan.items.filter((i) => i.id === c.item.id)
                  : []
            if (x.id === c.destination?.id) return { ...x, items: [...x.items, ...moving] }
            if (x.id !== c.id) return x
            if (c.type === 'iteration.move')
              return { ...x, items: x.items.filter((i) => i.id !== c.item.id) }
            if (c.type === 'iteration.add')
              return {
                ...x,
                items: [...x.items, ...c.items.map((i) => candidates.find((c) => c.id === i.id))],
              }
            if (c.type === 'iteration.update') return { ...x, ...c.value }
            return {
              ...x,
              status: 'closed',
              closed: {
                by: { name: '林知夏' },
                at: '2026-12-19T10:37:15Z',
                reason: c.reason,
                destination: targets.find((t) => t.id === c.destination?.id),
              },
            }
          }),
        )
      show(c.type)
      return { id: key }
    },
  }
  return (
    <main style={{ maxWidth: 1150, padding: '24px 18px 42px', margin: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 24,
        }}
      >
        <h1>迭代计划</h1>
        <select
          aria-label="模拟状态"
          className="source-select"
          onChange={(e) => {
            change(e.target.value)
            go('')
          }}
          value={mode}
        >
          {Object.entries({
            default: '正常',
            empty: '空',
            stale: '过期',
            viewer: '只读',
            expired: '超期',
            link: '需求概览',
            long: '长文字',
            busy: '加载中',
            error: '错误',
          }).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          切换主题
        </button>
        <button className="link" onClick={() => fail(true)}>
          下次失败
        </button>
        <output>{output}</output>
      </div>
      {mode === 'link' && !id ? (
        <div style={{ maxWidth: 222 }}>
          <IterationLink
            plan={{ ...active, name: '团队交付计划 · ' + 'long'.repeat(16) }}
            visit={go}
          />
        </div>
      ) : mode === 'busy' ? (
        <div role="status">正在加载…</div>
      ) : mode === 'error' ? (
        <div role="alert">
          读取失败<button onClick={props.reload}>重新加载</button>
        </div>
      ) : plan ? (
        <IterationDetail
          key={id}
          {...props}
          report={{
            plan: summary(plan),
            closed: plan.closed,
            today,
            targets,
            rows: plan.items,
            snapshot: 'demo',
          }}
        />
      ) : (
        <IterationIndex key={mode + id} {...props} data={data} history={history} jump={() => {}} />
      )}
    </main>
  )
}
