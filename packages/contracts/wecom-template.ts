import type { Template } from './catalog.ts'

export const wecomTemplate: Template = {
  section: '业务收集',
  kind: 'wecom',
  title: '企业微信',
  about: '通过官方智能机器人长连接接收指定成员的文本，不回告。群聊和私聊至少授权一项。',
  credential: '机器人 Secret 由部署主机单独提供。每个项目使用独立的机器人和凭据。',
  fields: [
    { id: 'corpId', title: '企业 ID', placeholder: 'ww_example', hint: '与消息中的企业 ID 核对。' },
    {
      id: 'botId',
      title: '机器人 ID',
      placeholder: 'aibot_example',
      hint: '在企业微信中选用智能机器人 API 长连接模式。',
    },
    {
      id: 'groups',
      title: '群聊与发言人',
      type: 'memo',
      optional: true,
      format: 'labels',
      limit: 4400,
      itemLimit: 201, // Two 100-character IDs and a separator.
      placeholder: 'wr_orders chen\nwr_orders luo',
      hint: '每行填写群 ID 和一名发言人的用户 ID，用空格隔开。最多 100 对。',
    },
    {
      id: 'directUsers',
      title: '私聊用户 ID',
      type: 'memo',
      optional: true,
      format: 'labels',
      limit: 4400,
      placeholder: 'chen\nlin',
      hint: '每行一个用户 ID，最多 100 人。群聊授权不包含私聊。',
    },
    {
      id: 'allowMissingCorp',
      title: '允许缺少企业 ID',
      type: 'check',
      initial: 'no',
      hint: '仅在受控会话确认平台没有传入时开启。此时只能按机器人和授权名单判断，无法核对发言人所属企业。',
    },
    {
      id: 'allowMissingTime',
      title: '允许缺少发送时间',
      type: 'check',
      initial: 'no',
      hint: '开启后无法判断未附时间的消息是否过期。明确过期或企业不符的消息始终拒收。',
    },
  ],
}
