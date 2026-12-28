const apiVersion = '0.1'
const invalid = '诊断汇总不可用，请检查权限和 Host 版本后重试。'

function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error(invalid)
  return value
}

// Only values built here can reach the preview. Never copy a source object
// or its strings into the report, even if the Host adds new summary fields.
function projectReport({ schemaVersion, agents, sessions, archived, node, total }) {
  if (schemaVersion !== 1 || count(archived) > count(sessions)) throw Error(invalid)
  const { online, engines: live } = node
  if (!Array.isArray(live) || live.length > 2) throw Error(invalid)
  const engines = ['codex', 'claude'].filter((name) => live.includes(name))
  if (engines.length !== live.length || online !== Boolean(engines.length)) throw Error(invalid)
  const turns = count(total.turns)
  const queued = count(total.queued)
  const running = count(total.running)
  const cancelling = count(total.cancelling)
  const failed = count(total.failed)
  const interrupted = count(total.interrupted)
  const contextErrors = count(total.contextErrors)
  if (queued + running + cancelling + failed + interrupted > turns || contextErrors > turns)
    throw Error(invalid)
  return {
    formatVersion: 1,
    appApiVersion: apiVersion,
    schemaVersion: 1,
    agents: count(agents),
    sessions,
    archived,
    node: { online, engines },
    total: { turns, queued, running, cancelling, failed, interrupted, contextErrors },
  }
}

function download(json) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = 'vibeone-diagnostics.json'
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

const row = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
}
const button = { type: 'button', style: { minHeight: 42 } }

export default {
  apiVersion,
  activate({ commands, panels, services, scope }) {
    const { element: h, openPanel, notify } = services.ui
    let active = true
    scope.add(() => {
      active = false
    })
    commands.register('run', async () => {
      if (!active) return
      let report
      try {
        report = projectReport(await services.workbench.request('insights.current'))
      } catch {
        throw Error(invalid)
      }
      if (active) openPanel('detail', { report })
    })
    panels.register('detail', ({ params }) => {
      if (!active || !params?.report) return null
      const report = projectReport(params.report)
      const json = JSON.stringify(report, null, 2) + '\n'
      const online = report.node.online
      let field
      return h(
        'section',
        {
          'aria-label': '脱敏诊断预览',
          style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 12 },
        },
        h(
          'div',
          {
            style: {
              ...row,
              gap: '6px 22px',
              borderBottom: '1px solid var(--border)',
              paddingBottom: 12,
            },
          },
          h(
            'strong',
            { style: { color: online ? 'var(--mint-fg)' : undefined } },
            online ? '节点在线' : '节点离线',
          ),
          h('span', null, report.sessions + ' 个对话'),
          h('span', null, report.total.turns + ' 轮'),
          h('span', null, report.total.failed + ' 轮失败'),
        ),
        h('small', null, '仅含版本、项目计数和节点状态。计数可能透露业务规模，下载前请核对。'),
        h('textarea', {
          ref: (el) => {
            field = el
          },
          readOnly: true,
          autoComplete: 'off',
          spellCheck: false,
          'aria-label': '脱敏诊断 JSON',
          rows: 12,
          value: json,
          style: {
            font: '13px/1.55 ui-monospace,Menlo,monospace',
            padding: 12,
            background: 'var(--code-bg)',
            color: 'var(--code-fg)',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
          },
        }),
        h(
          'div',
          { style: { ...row, justifyContent: 'space-between' } },
          h(
            'button',
            {
              ...button,
              onClick() {
                if (!active || !field?.isConnected) return
                field.focus()
                field.select()
              },
            },
            '选中全部',
          ),
          h(
            'button',
            {
              ...button,
              className: 'primary',
              onClick(event) {
                if (!active || !event.isTrusted || !event.currentTarget.isConnected) return
                try {
                  download(json)
                } catch {
                  notify('无法启动下载，可选中上方内容手动复制。')
                }
              },
            },
            '下载诊断 JSON',
          ),
        ),
        h('small', null, '桌面端或浏览器限制下载时，可选中上方内容手动复制。'),
      )
    })
  },
}
