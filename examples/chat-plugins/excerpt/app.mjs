export default {
  apiVersion: '0.1',
  activate({ commands, panels, services }) {
    const ui = services.ui
    commands.register('run', () => {
      const selected = services.workbench.snapshot()
      if (!selected?.text?.trim() || selected.text.length > 24000)
        throw Error('请选取 1 至 24,000 个字符。')
      const json = JSON.stringify(
        {
          specversion: '1.0',
          id: crypto.randomUUID(),
          type: 'io.vibeone.chat.excerpt.v1',
          source: 'urn:vibeone:chat:' + selected.project,
          datacontenttype: 'application/json',
          data: { text: selected.text },
        },
        null,
        2,
      )
      ui.openPanel('detail', { json })
    })
    panels.register('detail', ({ params }) => {
      const json = params?.json
      if (typeof json !== 'string') return '在消息下选择「分享给插件」，删去敏感内容后导出。'
      const h = ui.element
      return h(
        'div',
        null,
        h(
          'p',
          null,
          '文件包含选中的原文。用 chat-intake 复核并转入收件箱。桌面端可选中并复制下方 JSON。',
        ),
        h('textarea', {
          readOnly: true,
          value: json,
          rows: 8,
          'aria-label': '交接文件内容',
          onFocus: (e) => e.target.select(),
        }),
        h(
          'button',
          {
            className: 'primary',
            onClick() {
              const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
              const anchor = document.createElement('a')
              anchor.href = url
              anchor.download = 'excerpt.json'
              anchor.click()
              setTimeout(() => URL.revokeObjectURL(url), 1500)
            },
          },
          '浏览器下载 JSON',
        ),
      )
    })
  },
}
