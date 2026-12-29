import { useCallback, useRef, useState } from 'react'
import { workFilters } from '../../apps/web/src/withdrawal-view.tsx'
import {
  DependencyPanel,
  DependencyCounts,
  DependencyRisk,
  DownstreamHint,
  StatusHint,
  dependencyPageSize,
  dependencyFilter,
} from '../../apps/web/src/dependency-view.tsx'
import { DependencyDialog } from '../../apps/web/src/dependency-dialog.tsx'
import '../../apps/web/src/form-frame.css'
import '../../apps/web/src/assignment.css'

const peer = (id, title, extra = {}) => ({
  id,
  version: 8,
  title,
  ownerName: '陆以宁',
  stage: 'development',
  ...extra,
})
const seed = peer('VO-128', '按门店导出退款明细', {
  ownerName: '罗新',
  version: 12,
  stage: 'release',
})
const upstream = peer('VO-96', '按角色验证导出权限', { status: 'withdrawn' })
const downstream = peer('VO-136', '对账服务读取退款明细', { ownerName: '赵梦祺', stage: 'design' })
const other = peer('VO-116', '脱敏手机号和员工编码', { ownerName: '庄敏', stage: 'review' })
const ready = peer('VO-51', '同步业务日期', { stage: 'done' })
const actor = { name: '罗新', id: 'luo' },
  at = '2026-12-10T04:00:00.000Z'
const link = (peer, reason) => ({
  id: 'd-' + peer.id,
  version: 1,
  actor,
  createdAt: at,
  reason,
  peer,
  downstreamVersion: 12,
  upstreamVersion: 8,
})
const waiting = link(upstream, '导出文件必须按门店角色控制。')
const blocking = link(downstream, '对账服务需要先校验退款列。')
const candidates = [
  other,
  ...Array.from({ length: 13 }, (_, i) => peer('VO-' + (141 + i), '华南仓库导出配置 ' + (i + 1))),
]
const past = Array.from({ length: 13 }, (_, i) => ({
  ...link({ ...ready, id: 'VO-' + (51 + i) }, '日期协议需统一。'),
  direction: i % 2 ? 'blocking' : 'waiting',
  removed: i === 0 ? { at, actor, reason: '上游日期已由现有接口提供。' } : undefined,
}))
const filters = { ...workFilters, ...dependencyFilter }
const name = '慧星商贸 · VO'
const sample = async (items, offset, loading) => {
  if (loading) await new Promise((done) => setTimeout(done, 600))
  return { total: items.length, offset, items: items.slice(offset, offset + dependencyPageSize) }
}
export function DependencyStudy({ Modal }) {
  const [mode, toggle] = useState('normal')
  const [dark, theme] = useState(false)
  const [filter, scope] = useState('active')
  const [view, show] = useState()
  const [outcome, tell] = useState('')
  const [wait, change] = useState([waiting])
  const [blocked, block] = useState([blocking])
  const [old, archive] = useState(past)
  const [target, anchor] = useState(seed)
  const lost = useRef('')
  const failed = useRef(false)
  const edit = mode !== 'viewer' && mode !== 'frozen' && mode !== 'approved'
  const active = { waiting: wait, blocking: blocked, history: old.length, revision: 17 }
  function reset(mode) {
    toggle(mode)
    failed.current = false
    lost.current = ''
    tell('')
    scope('active')
    anchor(mode === 'long' ? { ...seed, title: 'X'.repeat(160) } : seed)
    change(
      mode === 'empty' || mode === 'approved' || mode === 'history'
        ? []
        : mode === 'long'
          ? [
              link(
                { ...upstream, title: 'Q'.repeat(160), ownerName: 'Y'.repeat(64) },
                '长'.repeat(240),
              ),
            ]
          : mode === 'limit'
            ? Array.from({ length: 16 }, (_, i) =>
                link(peer('VO-' + (401 + i), '工作 ' + i), '范围核对'),
              )
            : [waiting],
    )
    block(mode === 'empty' || mode === 'history' ? [] : [blocking])
    archive(mode === 'empty' ? [] : past)
  }
  const visit = (id) => {
    tell('打开 ' + id)
    show(undefined)
  }
  const history = useCallback(
    async (offset) => sample(old, offset, mode === 'loading'),
    [old, mode],
  )
  const options = useCallback(
    async (q, offset) => {
      if (mode === 'error' && !failed.current) {
        failed.current = true
        throw Error('列表暂时不可用。')
      }
      const items = candidates.filter(
        (row) =>
          !wait.some((entry) => entry.peer.id === row.id) &&
          (row.id + ' ' + row.title).toLowerCase().includes(q.toLowerCase()),
      )
      return sample(items, offset, mode === 'loading')
    },
    [mode, wait],
  )
  async function save(input, key) {
    if (mode === 'slow') await new Promise((done) => setTimeout(done, 700))
    if (mode === 'conflict') throw Error('依赖已更新，请重新核对。')
    if (mode === 'cycle') throw Error('会产生循环依赖，请选择其他前置。')
    if (mode === 'lost') {
      if (!lost.current) {
        lost.current = key
        throw new TypeError('network')
      }
      if (lost.current !== key) throw Error('请求编号已变化')
    }
    if (input.type === 'requirement.dependencyAdd')
      change([
        link(
          candidates.find((c) => c.id === input.upstream.id),
          input.reason,
        ),
        ...wait,
      ])
    else {
      const entry = wait.find((w) => w.id === input.relation.id)
      change(wait.filter((w) => w.id !== entry.id))
      archive([
        { ...entry, direction: 'waiting', removed: { at, actor, reason: input.reason } },
        ...old,
      ])
    }
    tell(JSON.stringify(input))
    show(undefined)
  }
  const counts = { waiting: wait.length, blocking: blocked.length }
  const visible =
    filter === 'active' ||
    filter === 'all' ||
    filter === 'mine' ||
    (filter === 'dependencies' && !!(wait.length || blocked.length))
  return (
    <main
      style={{ maxWidth: 1150, margin: 'auto', padding: '12px 15px', overflowWrap: 'anywhere' }}
    >
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select
          className="source-select"
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => reset(e.target.value)}
        >
          {Object.entries({
            normal: '前置撤回',
            empty: '没有依赖',
            history: '历史记录',
            viewer: '只读',
            approved: '已批准',
            frozen: '下游撤回',
            loading: '正在加载',
            error: '读取失败',
            conflict: '过期',
            cycle: '循环依赖',
            lost: '连接中断',
            slow: '提交中',
            stale: '工作台过期',
            limit: '已达上限',
            long: '长记录',
          }).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <div
        style={{ display: 'flex', alignItems: 'start', gap: 26, marginTop: 16, flexWrap: 'wrap' }}
      >
        <section className="queue" style={{ minWidth: 0, maxWidth: '100%' }}>
          <div className="queue-head">
            <h2>需求池</h2>
            <div className="rw-filter">
              <div className="filters">
                {Object.entries(filters).map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={filter === key}
                    className={key === filter ? 'selected' : ''}
                    onClick={() => scope(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {visible ? (
            <button className="item chosen" type="button" onClick={() => visit(target.id)}>
              <code>{target.id}</code>
              <strong>{target.title}</strong>
              <DependencyCounts {...counts} />
            </button>
          ) : (
            <p className="note">暂无有关联的在途需求。</p>
          )}
        </section>
        <article style={{ flex: '1 1 460px', maxWidth: 625, minWidth: 0 }}>
          {visible && (
            <>
              <h1>{target.title}</h1>
              <h3>验收标准</h3>
              <p>文件仅包含该角色可查看的退款记录。</p>
              <DependencyPanel data={active} edit={edit} show={show} visit={visit} />
              <div className="separator" />
              <h3>发布与运维</h3>
              <StatusHint waiting={counts.waiting} show={() => show('waiting')} />
              <button className="outline small" type="button" disabled={!!wait.length || !edit}>
                创建发布计划
              </button>
              {!!wait.length && (
                <p className="note">
                  迭代 · <DependencyRisk waiting={wait.map((e) => e.peer.id)} />
                </p>
              )}
              <div className="rw-effect">
                <DownstreamHint count={counts.blocking} />
              </div>
            </>
          )}
          <p className="dp-outcome" role="status">
            {outcome}
          </p>
        </article>
      </div>
      {view && (
        <DependencyDialog
          Modal={Modal}
          project={name}
          section={view}
          target={target}
          data={active}
          edit={edit}
          stale={mode === 'stale'}
          visit={visit}
          close={() => show(undefined)}
          reload={() => {
            show(undefined)
            reset('normal')
          }}
          candidates={options}
          history={history}
          save={save}
        />
      )}
    </main>
  )
}
