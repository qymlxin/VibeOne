import { useState, useCallback, useRef } from 'react'
import { HandoverDialog, WorkHandoverButton } from '../../apps/web/src/ownership-view.tsx'
import { coordinator, ownershipPageSize } from '../../packages/contracts/ownership.ts'
import '../../apps/web/src/members.css'

const team = [
  { id: 'lin', name: '林知夏', roles: ['product'] },
  { id: 'lu', name: '陆扬', roles: ['developer'] },
  { id: 'chen', name: '陈一', roles: ['reviewer'] },
  { id: 'yi', name: '易遥', roles: ['operator'] },
  { id: 'read', name: '周阅', roles: ['viewer'] },
]
const removed = { id: 'tm-15028b99-bc23-4521-9755-85baa9423e17', name: '姚森' }
const old = { from: removed.id, name: removed.name, health: 'missing' }
const build = {
  id: 'VO-127',
  title: '结算单明细按门店导出',
  stage: 'development',
  version: 4,
  recheck: true,
  positions: [old, { ...old, task: { id: 'T-8', title: '核对脱敏与下载权限', role: 'qa' } }],
}
const initial = [
  build,
  {
    id: 'VO-130',
    title: '配额告警与恢复',
    stage: 'design',
    version: 3,
    recheck: false,
    positions: [
      { from: 'read', health: 'role', task: { id: 'T-5', title: '增加告警检查', role: 'sre' } },
    ],
  },
  {
    id: 'VO-131',
    title: '会员通知记录',
    stage: 'review',
    version: 11,
    recheck: false,
    positions: [
      { ...old, task: { id: 'T-2', title: '对接短信服务', role: 'backend' }, lock: 'review' },
    ],
  },
  {
    id: 'VO-132',
    title: '退款对账',
    stage: 'definition',
    version: 2,
    recheck: false,
    positions: [{ ...old, lock: 'run' }],
  },
  {
    id: 'VO-133',
    title: '调整库存查询',
    stage: 'release',
    version: 41,
    recheck: false,
    positions: [{ from: removed.id, health: 'missing', lock: 'dispatch' }],
  },
]
export function OwnershipStudy({ Modal }) {
  const [mode, set] = useState('normal')
  const [dark, theme] = useState(false)
  const [visible, open] = useState()
  const [message, tell] = useState('')
  const [rows, update] = useState(initial)
  const members = mode === 'noCandidate' ? team.filter((m) => m.id !== 'lu') : team
  const retry = useRef('')
  const first = useRef(true)
  const load = useCallback(
    async (query, offset) => {
      if (mode === 'failed') throw Error()
      if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 850))
      let source =
        mode === 'empty'
          ? []
          : mode === 'pages'
            ? Array.from({ length: 11 }, (_, i) => ({
                ...build,
                id: 'VO-' + (200 + i),
                title: '退款-' + 'Z'.repeat(98),
              }))
            : rows
      if (query.requirement) source = source.filter((i) => i.id === query.requirement)
      if (query.member)
        source = source
          .map((i) => ({ ...i, positions: i.positions.filter((p) => p.from === query.member) }))
          .filter((i) => i.positions.length)
      return {
        items: source.slice(offset, offset + ownershipPageSize),
        offset,
        total: source.length,
      }
    },
    [mode, rows],
  )
  async function save(data, key) {
    if (mode === 'conflict') throw Error('内容已更新，请刷新并核对后重试')
    if (mode === 'retry' && first.current) {
      first.current = false
      retry.current = key
      throw TypeError('offline')
    }
    if (retry.current && key !== retry.current) throw Error('重试键变化')
    if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 800))
    update(
      rows
        .map((i) => ({
          ...i,
          positions: i.positions.filter(
            (p) => !data.assignments.some((ref) => ref.id === i.id && ref.taskId === p.task?.id),
          ),
        }))
        .filter((i) => i.positions.length),
    )
    tell(JSON.stringify(data))
  }
  return (
    <main style={{ maxWidth: 850, margin: 'auto', padding: 16, overflowWrap: 'anywhere' }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select
          aria-label="模拟状态"
          className="source-select"
          value={mode}
          onChange={(e) => {
            set(e.target.value)
            update(initial)
            retry.current = ''
            first.current = true
            tell('')
          }}
        >
          {Object.entries({
            normal: '正常',
            viewer: '观察者',
            noCandidate: '无共同人选',
            empty: '空',
            failed: '读取失败',
            retry: '掉线',
            slow: '加载',
            conflict: '冲突',
            pages: '多页',
            stale: '过期',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <section className="queue-head" style={{ maxWidth: 294, paddingInline: 0 }}>
        <div className="row">
          <h2>需求池</h2>
          <small className="counter">100</small>
          <span className="grow" />
          {mode !== 'viewer' && (
            <>
              <WorkHandoverButton compact open={() => open({})} />
              <button className="primary small">新建</button>
            </>
          )}
        </div>
      </section>
      <aside style={{ marginBlock: 24, maxWidth: 280 }}>
        <div className="section-title">
          <h4>协作成员</h4>
          {mode !== 'viewer' && (
            <WorkHandoverButton label="交接" open={() => open({ requirement: 'VO-127' })} />
          )}
        </div>
        <div className="fact">
          <small>需求负责人</small>
          <span>姚森</span>
        </div>
        <p className="oh-warning">部分负责人不可用或权限不符。</p>
      </aside>
      {mode !== 'viewer' && (
        <>
          <section className="directory">
            <article className="dir-person">
              <div className="dir-id">
                <span>陆</span>
                <div>
                  <strong>陆扬</strong>
                  <small>本地 · lu</small>
                </div>
              </div>
              <div className="dir-roles">
                <span>开发人员</span>
              </div>
              <span className="dir-state active">可用</span>
              <div className="dir-actions">
                <WorkHandoverButton
                  label="查看陆扬的交接工作"
                  compact
                  open={() => open({ member: 'lu', name: '陆扬' })}
                />
                <button className="outline">管理权限</button>
                <button className="link">停用</button>
              </div>
            </article>
            <article className="dir-person">
              <div className="dir-id">
                <span>姚</span>
                <div>
                  <strong>{removed.name}</strong>
                  <small>本地 · {removed.id}</small>
                </div>
              </div>
              <div className="dir-roles">
                <span>开发人员</span>
              </div>
              <span className="dir-state">已停用</span>
              <div className="dir-actions">
                <WorkHandoverButton
                  label="查看姚森的交接工作"
                  compact
                  open={() => open({ member: removed.id, name: removed.name })}
                />
                <button className="outline">重发邀请</button>
              </div>
            </article>
          </section>
          <label>
            负责人
            <select aria-label="负责人" defaultValue="">
              <option value="" disabled>
                原负责人已不可用，请重新选择
              </option>
              {team.filter(coordinator).map((m) => (
                <option key={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        </>
      )}
      <p>{message}</p>
      {visible && (
        <HandoverDialog
          Modal={Modal}
          project="星云商城 · VO"
          initial={visible}
          members={members}
          load={load}
          save={save}
          stale={mode === 'stale'}
          close={() => open()}
          visit={(id, tasks) => {
            open()
            tell(id + '/' + (tasks ? 'tasks' : 'overview'))
          }}
        />
      )}
    </main>
  )
}
