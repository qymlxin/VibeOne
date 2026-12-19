import { useState } from 'react'
import { Bell } from 'lucide-react'
import { NotificationList } from '../../apps/web/src/notification-view.tsx'
const mock = [
  ['VO-129', '订单中心支持批量导出', { kind: 'review', stage: 'review', actor: '顾星辰' }],
  ['VO-128', '移动端结算页增加地址校验', { kind: 'deadline', due: '2026-12-17', tasks: 2 }],
  ['VO-127', '退款结果需要按门店汇总', { kind: 'clarification', count: 2 }],
  ['VO-126', '为采购订单补全操作历史', { kind: 'assignment', owner: true, tasks: 2 }],
  [
    'VO-125',
    '商家工作台接入企业单点登录',
    { kind: 'following', event: 'comment.add', actor: '周衡' },
  ],
  ['VO-124', '解决结算明细重复入账问题', { kind: 'review', stage: 'release', actor: '陈舟' }],
].map(([requirement, title, source], index) => ({
  id: 6 - index,
  requirement,
  title,
  source,
  at: '2026-12-19T0' + (9 - index) + ':50:00.000Z',
  read: index > 3,
}))
const incidents = [
  ['退款明细的批量下载耗时偏高', 'action', 2, '2026-12-18'],
  ['库存变化记录延迟', 'handover'],
  ['缩略图读取超时', 'claim'],
  ['订单同步延迟', 'verify', 1],
  ['连接池曾超过上限', 'review'],
  ['支付回调重试', 'action', 1, '2026-12-19'],
].map(([title, event, count, due], i) => ({
  ...mock[i],
  requirement: i === 0 ? 'VO-128' : undefined,
  title,
  source: { kind: 'incident', event, incident: 'ops-' + i, count, due },
}))
export function NotificationsStudy({ Modal }) {
  const [mode, change] = useState('normal')
  const [set, write] = useState(mock)
  const [fail, failNext] = useState(false)
  const [dark, theme] = useState(false)
  const [output, show] = useState('')
  const rows =
    mode === 'empty'
      ? []
      : mode === 'long'
        ? Array.from({ length: 21 }, (_, i) => ({
            ...mock[4],
            read: false,
            id: 25 - i,
            source: { ...mock[4].source, actor: 'N'.repeat(84) },
            title: 'L'.repeat(118),
            requirement: 'SCHEDULE-123456789' + i,
          }))
        : set
  const unread = rows.filter((r) => !r.read).length
  function feed(query) {
    const items = rows.filter(
      (r) => (query.kind === 'all' || query.kind === r.source.kind) && (!query.unread || !r.read),
    )
    return {
      data: ['loading', 'error'].includes(mode)
        ? undefined
        : {
            items: items.slice(query.offset, query.offset + 20),
            offset: query.offset,
            total: items.length,
            all: rows.length,
            unread,
            through: rows[0]?.id ?? 0,
            today: '2026-12-19',
            stamp: 'current',
            revision: 'current',
          },
      failed: mode === 'stale' || mode === 'error',
      reload() {
        change('normal')
      },
    }
  }
  async function mark(page, row) {
    if (fail) {
      failNext(false)
      throw Error('标记失败，请重试。')
    }
    const current =
      mode === 'concurrent' && !row
        ? [
            {
              ...mock[0],
              id: page.through + 1,
              requirement: 'VO-208',
              title: '确认期间刚收到的通知',
            },
            ...set,
          ]
        : set
    write(
      current.map((r) =>
        (row ? r.id === row.id : r.id <= page.through) ? { ...r, read: true } : r,
      ),
    )
  }
  return (
    <main style={{ maxWidth: 1080, margin: 'auto', padding: '26px 18px 56px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 22,
        }}
      >
        <button
          style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--blue)' }}
          onClick={() => change('normal')}
        >
          <Bell size={17} />
          我的通知 <b>{unread}</b>
        </button>
        <select
          aria-label="模拟状态"
          className="source-select"
          value={mode}
          onChange={(e) => {
            write(
              e.target.value === 'incidents'
                ? incidents
                : e.target.value === 'findings'
                  ? mock.map((m, i) =>
                      i < 2
                        ? {
                            ...m,
                            source: {
                              kind: 'finding',
                              stage: i === 0 ? 'review' : 'codeReview',
                              count: i === 0 ? 2 : 1,
                            },
                          }
                        : m,
                    )
                  : mock,
            )
            change(e.target.value)
            show('')
          }}
        >
          {Object.entries({
            normal: '正常',
            findings: '评审问题',
            incidents: '事件响应',
            long: '长字段',
            empty: '空',
            concurrent: '并发',
            stale: '过期',
            loading: '加载中',
            error: '错误',
          }).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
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
        <button className="link" onClick={() => failNext(true)}>
          下次失败
        </button>
        <output>{output}</output>
      </div>
      <h1>我的通知</h1>
      <p style={{ color: 'var(--dim)', fontSize: 13, lineHeight: 1.6, margin: '10px 0 22px' }}>
        仅你可见。打开通知将标为已读，时间均为 UTC。
      </p>
      <NotificationList
        key={mode}
        feed={feed}
        project="星云商城"
        Modal={Modal}
        mark={mark}
        visit={(id, tab) => show(id + ' / ' + tab)}
        eventName={() => '添加评论'}
      />
    </main>
  )
}
