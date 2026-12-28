export default {
  apiVersion: '0.1',
  activate({ commands, panels, services }) {
    commands.register('run', () =>
      services.composer.insertText(
        '请先给出协作计划，待确认后开始。\n\n目标与使用场景：\n约束与非目标：\n设计与风险：\n任务、负责人及依赖：\n评审要点：\n验收和回滚条件：',
      ),
    )
    panels.register('detail', () =>
      services.ui.element(
        'p',
        null,
        '先填目标与约束，再邀请相关成员逐项评审。插入后仍需手动发送。',
      ),
    )
  },
}
