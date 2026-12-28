// Standalone App 0.1. Keep the projection in the Host's temporary panel
// parameters only. A period change is a local view of that snapshot.
const line = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 6,
  flexWrap: 'wrap',
}
const stack = { display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 8, minWidth: 0 }
const section = { ...stack, borderTop: '1px solid var(--border)', paddingTop: 12 }
const number = (value) => BigInt(value).toLocaleString('zh-CN')
const tokens = (metrics, key) => (metrics.reported ? number(metrics[key]) : '未上报')
const labels = { codex: 'Codex', claude: 'Claude Code' }
const states = [
  ['succeeded', '成功'],
  ['failed', '失败'],
  ['interrupted', '中断'],
  ['cancelled', '已取消'],
  ['queued', '排队中'],
  ['running', '执行中'],
  ['cancelling', '取消中'],
]

export default {
  apiVersion: '0.1',
  activate({ commands, panels, services }) {
    const { element: h, openPanel, refresh } = services.ui
    let period = 7
    commands.register('run', async () => {
      const report = await services.workbench.request('insights.current')
      period = 7
      openPanel('detail', { report })
    })

    function table(label, head, rows) {
      const cells = (tag, values) =>
        values.map((value, i) =>
          h(
            i === 0 ? 'th' : tag,
            {
              key: i,
              scope: i === 0 && tag === 'td' ? 'row' : tag === 'th' ? 'col' : undefined,
              style: {
                textAlign: i ? 'right' : 'left',
                fontWeight: tag === 'th' ? 600 : 400,
                verticalAlign: 'top',
                padding: '6px 2px',
                borderBottom: '1px solid var(--border)',
              },
            },
            value,
          ),
        )
      return h(
        'table',
        {
          'aria-label': label,
          style: { tableLayout: 'fixed', width: '100%', borderCollapse: 'collapse', fontSize: 13 },
        },
        h('thead', null, h('tr', null, ...cells('th', head))),
        h('tbody', null, ...rows.map((row) => h('tr', { key: row[0] }, ...cells('td', row)))),
      )
    }

    function rangeButton(days) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': period === days,
          style: {
            minHeight: 42,
            background: period === days ? 'var(--selected)' : undefined,
            color: 'var(--selected-fg)',
          },
          onClick: () => {
            period = days
            refresh()
          },
        },
        '近 ' + days + ' 天',
      )
    }

    function windowView(report) {
      const totals = period === 7 ? report.last7 : report.last30
      const days = report.days.slice(-period)
      const max = Math.max(1, ...days.map((d) => d.turns))
      const value = (key, label) =>
        h(
          'div',
          null,
          h('small', null, label),
          h(
            'strong',
            { style: { display: 'block', fontSize: 20, lineHeight: 1.45 } },
            tokens(totals, key),
          ),
        )
      return h(
        'div',
        { style: stack },
        h(
          'div',
          { style: line },
          h('div', { style: line }, rangeButton(7), rangeButton(30)),
          h('small', null, 'UTC · 含今天'),
        ),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 10 } },
          value('input', '输入 Token'),
          value('output', '输出 Token'),
        ),
        h(
          'small',
          { role: 'status' },
          number(totals.turns) + ' 轮对话，' + number(totals.reported) + ' 轮上报了用量',
        ),
        totals.turns === 0
          ? h('p', null, '这段时间还没有对话轮次。')
          : h(
              'div',
              {
                'aria-hidden': true,
                style: {
                  height: 64,
                  display: 'flex',
                  alignItems: 'end',
                  gap: 3,
                  borderBottom: '1px solid var(--border-strong)',
                },
              },
              ...days.map((day) =>
                h('span', {
                  key: day.date,
                  style: {
                    flex: 1,
                    height: (100 * day.turns) / max + '%',
                    minHeight: day.turns ? 2 : 0,
                    borderRadius: '3px 3px 1px 1px',
                    background: 'var(--primary)',
                  },
                }),
              ),
            ),
        h(
          'div',
          { style: line },
          h('small', null, days[0].date.slice(5)),
          h('small', null, totals.turns ? '每日轮次 · 最高 ' + number(max) : '每日轮次'),
          h('small', null, days.at(-1).date.slice(5)),
        ),
        h(
          'details',
          null,
          h(
            'summary',
            { style: { cursor: 'pointer', paddingBlock: 9, color: 'var(--selected-fg)' } },
            '每日明细',
          ),
          table(
            '每日明细',
            ['日期', '轮次', '已上报'],
            days.map((day) => [day.date, number(day.turns), number(day.reported)]),
          ),
        ),
      )
    }

    function lifetime(report) {
      const total = report.total
      return h(
        'div',
        { style: section },
        h('h3', null, '全部历史 · ' + number(total.turns) + ' 轮'),
        table(
          '全部历史用量',
          ['SDK', '轮次', '输入', '输出'],
          Object.entries(labels).map(([key, label]) => {
            const row = report.engines[key]
            return [label, number(row.turns), tokens(row, 'input'), tokens(row, 'output')]
          }),
        ),
        h(
          'small',
          null,
          states.map(([key, label]) => label + ' ' + number(total[key])).join(' · '),
        ),
        h('small', null, '上下文错误 ' + number(total.contextErrors) + ' 次 · 含已归档会话'),
      )
    }

    panels.register('detail', ({ params }) => {
      const report = params?.report
      if (!report) return null
      const { node } = report
      return h(
        'section',
        {
          'aria-label': '项目用量与诊断',
          style: {
            ...stack,
            gap: 14,
            overflowWrap: 'anywhere',
            fontVariantNumeric: 'tabular-nums',
          },
        },
        report.total.turns ? windowView(report) : h('p', { role: 'status' }, '还没有对话轮次。'),
        report.total.turns ? lifetime(report) : null,
        h(
          'div',
          { style: section },
          h(
            'div',
            { style: line },
            h('h3', null, '项目诊断'),
            h(
              'small',
              { style: { color: node.online ? 'var(--mint-fg)' : 'var(--fg-muted)' } },
              node.online ? '执行节点在线' : '节点离线',
            ),
          ),
          h(
            'p',
            null,
            number(report.members) +
              ' 位成员 · ' +
              number(report.agents) +
              ' 个 Agent · ' +
              number(report.sessions) +
              ' 个会话，其中 ' +
              number(report.archived) +
              ' 个已归档',
          ),
          h(
            'small',
            null,
            [
              '数据库结构版本 ' + report.schemaVersion,
              ...node.engines.map((key) => labels[key]),
            ].join(' · '),
          ),
          h('small', null, '如需刷新，请返回项目插件，再次选择“查看项目用量”。'),
        ),
      )
    })
  },
}
