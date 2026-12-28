// @ts-check
/** @type {import('./app-types.js').DraftApp} */
export default {
  apiVersion: '0.1',
  activate({ commands, panels, services }) {
    commands.register('draft', () =>
      services.composer.insertText('目标\n\n方案\n\n验收条件\n'),
    )
    panels.register('guide', () =>
      services.ui.element('p', null, '仅插入模板，编辑核对后再发送。'),
    )
  },
}
