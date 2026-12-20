import { useCallback, useState, useRef } from 'react'
import { WorkloadDialog } from '../../apps/web/src/workload-dialog.tsx'
import { TeamStrip, AssignmentNote, WorkloadAtClose } from '../../apps/web/src/workload-view.tsx'
import { TaskRecord, MissingTask } from '../../apps/web/src/workload-task.tsx'
import { workloadPageSize, excess } from '../../packages/contracts/workload.ts'
import '../../apps/web/src/iteration-view.css'
import '../../apps/web/src/assignment.css'
import '../../apps/web/src/form-frame.css'

const plan = { id: 'sprint', version: 3, name: '订单体验 · 第 12 期' }
const initial = { lin: 3, han: 2, former: 0 }
const choices = {
  normal: '正常',
  viewer: '只读',
  closed: '已结项',
  legacy: '旧结项',
  empty: '空迭代',
  long: '超长文字',
  loading: '加载中',
  error: '加载失败',
  conflict: '冲突',
  lost: '断线',
  slow: '保存中',
  stale: '过期',
}
const long = 'Refunds'.repeat(21)
const owners = [
  ['lin', '林知夏'],
  ['han', '韩旭'],
  ['former', '原成员'],
  ['ting', '许婷'],
  ['zhou', '周倩'],
  ...Array.from({ length: 10 }, (_, i) => ['user' + i, '候选成员 ' + i]),
]
const tasks = [
  ['lin', 'doing', '联调订单导出接口'],
  ['lin', 'waiting', '导出结果下载页面'],
  ['lin', 'ready', '导出进度轮询'],
  ['lin', 'planned', '灰度数据迁移'],
  ['han', 'ready', '手机端订单摘要'],
  ['han', 'held', '回归导出权限'],
  ['former', 'held', '修正地址识别'],
  ['ting', 'planned', '下载文件脱敏'],
].map(([owner, state, title], i) => ({
  requirement: 'VO-' + (129 - Math.floor(i / 2)),
  title: i < 3 ? '订单筛选和导出' : '地址与退款数据核对',
  stage: state === 'planned' ? 'design' : 'development',
  task: {
    id: 'T-' + (i + 1),
    title,
    owner,
    state,
    role: i % 2 ? 'frontend' : 'backend',
    ownerName: owners.find((m) => m[0] === owner)[1],
    handover: owner === 'former',
    locked: i === 5,
    firstPending: state === 'waiting' ? 'T-1' : undefined,
  },
}))
const unplanned = { requirement: 'VO-124', title: '订单批量修订', stage: 'definition' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const zero = () => ({ open: 0, doing: 0, ready: 0, waiting: 0, held: 0, planned: 0, handover: 0 })
function sum(items) {
  const result = zero()
  for (const { task } of items)
    if (task) {
      result.open++
      result[task.state]++
      if (task.handover) result.handover++
    }
  return result
}
export function WorkloadStudy({ Modal }) {
  const [mode, select] = useState('normal')
  const [dark, toggle] = useState(false)
  const [visible, show] = useState(false)
  const [outcome, notify] = useState('')
  const [limits, save] = useState(initial)
  const [focus, jump] = useState()
  const retry = useRef(false)
  const first = useRef()
  const closed = mode === 'closed' || mode === 'legacy'
  const empty = mode === 'empty'
  const label = mode === 'long' ? long : plan.name
  const rows = empty ? [] : [...tasks, unplanned]
  const members = owners.map(([id, name]) => ({
    id,
    name: mode === 'long' && id === 'lin' ? long : name,
    eligible: id !== 'former',
    limit: empty ? undefined : limits[id],
    ...sum(rows.filter((t) => t.task?.owner === id)),
  }))
  const summary = {
    ...sum(rows),
    people: members.filter((m) => m.open || m.limit !== undefined).length,
    over: members.filter((m) => excess(m)).length,
    unsplit: empty ? 0 : 1,
    stamp: '7'.repeat(64),
  }
  const load = useCallback(
    async ({ view, q, scope, owner, offset }) => {
      await wait(mode === 'loading' ? 620 : 35)
      if (mode === 'error' && !retry.current) {
        retry.current = true
        throw Error('分工暂时不可用')
      }
      const people = view === 'members'
      let data = people
        ? members.filter((m) => {
            if (scope === 'all') return true
            if (scope === 'assigned') return m.open || m.limit !== undefined
            return scope === 'over' ? excess(m) : m.handover
          })
        : rows.filter((r) => {
            if (!r.task) return scope === 'unsplit'
            if (owner && r.task.owner !== owner) return false
            return (
              scope === 'all' || r.task.state === scope || (scope === 'handover' && r.task.handover)
            )
          })
      data = data.filter((r) =>
        (people
          ? r.id + ' ' + r.name
          : r.requirement + ' ' + r.title + ' ' + r.task?.id + ' ' + r.task?.title
        )
          .toLowerCase()
          .includes(q.toLowerCase()),
      )
      return {
        view,
        offset,
        total: data.length,
        stamp: summary.stamp,
        items: data.slice(offset, offset + workloadPageSize),
      }
    },
    [mode, limits],
  )
  function close() {
    show(false)
  }
  const commit = async (input, key) => {
    if (mode === 'slow') await wait(710)
    if (mode === 'conflict') throw Error('分工已更新，请重新核对。')
    if (mode === 'lost') {
      if (!first.current) {
        first.current = JSON.stringify([input, key])
        throw new TypeError('Offline')
      }
      if (first.current !== JSON.stringify([input, key])) throw Error('重复操作不一致')
    }
    notify(JSON.stringify(input))
    save({ ...limits, [input.owner]: input.limit ?? undefined })
    close()
  }
  function visit(id, task) {
    close()
    jump(task)
    notify('打开 ' + id + (task ? ' · ' + task : ''))
  }
  return (
    <main
      style={{ maxWidth: 1080, padding: '24px 18px', margin: '0 auto', overflowWrap: 'anywhere' }}
    >
      <div className="it-header">
        <h1>迭代计划</h1>
        <select
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => {
            select(e.target.value)
            save(initial)
            notify('')
            jump(undefined)
            retry.current = false
            first.current = undefined
          }}
        >
          {Object.entries(choices).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <section className="it-board">
        <div className="it-milestone">
          <div className="it-main">
            <div className="it-strip">2026-12-12 至 2026-12-25</div>
            <h2>{label}</h2>
            <p>验证订单导出、地址核对和退款凭据。</p>
          </div>
          <div className="it-numbers">
            <div>
              已交付 <strong>2 / 7 项</strong>
            </div>
          </div>
        </div>
        <TeamStrip
          summary={mode === 'legacy' ? undefined : summary}
          closed={closed}
          show={() => show(true)}
        />
        <h3>迭代范围</h3>
        <p>VO-129 · 订单筛选和导出</p>
        <AssignmentNote open={2} ready={0} doing={1} owner={false} development />
        {focus && (
          <TaskRecord id={focus} selected={focus}>
            {focus} · {tasks.find((r) => r.task.id === focus)?.task.title}
          </TaskRecord>
        )}
        {closed && <MissingTask id="T-22" />}
        <details>
          <summary>核对结项提示</summary>
          <WorkloadAtClose summary={summary} />
        </details>
      </section>
      <output className="wl-outcome">{outcome}</output>
      {visible && (
        <WorkloadDialog
          Modal={Modal}
          plan={{ ...plan, name: label }}
          stamp={summary.stamp}
          editable={!closed && mode !== 'viewer'}
          closed={closed}
          stale={mode === 'stale'}
          changed={false}
          load={load}
          close={close}
          reload={() => {
            notify('重新核对')
            close()
          }}
          visit={visit}
          commit={commit}
        />
      )}
    </main>
  )
}
