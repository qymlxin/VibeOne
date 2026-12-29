import { loadConfig } from '../apps/server/config.ts'
import { receiveChat } from '../apps/server/chat.ts'
import { wecomMessage } from '../apps/server/wecom-message.ts'
import type { Store } from '../apps/server/store.ts'
import { testKey } from '../tests/fixtures.ts'
import { wecom, wecomFrame, wecomDirect } from '../tests/wecom-fixture.ts'

// No background channels. Seed the private project through the same parser and transaction.
export function setupWecom(config: { users: unknown[]; projects: unknown[] }, store: Store) {
  const members = [
    { id: 'wecom_admin', name: '接入管理员', roles: ['admin'] },
    { id: 'wecom_product', name: '需求负责人', roles: ['product'] },
    { id: 'wecom_viewer', name: '业务观察员', roles: ['viewer'] },
  ]
  const users = members.map(({ id }) => ({ id, key: 'USER_' + id.toUpperCase() }))
  const project = loadConfig(
    {
      users,
      projects: [
        {
          id: 'WECOM',
          name: '企业微信收件验收',
          members,
          wecom: { ...wecom, allowMissingCorp: true, allowMissingTime: true },
        },
      ],
    },
    testKey,
  ).projects[0]!
  config.users.push(...users)
  config.projects.push(project)
  const now = Date.now()
  const limited = wecomDirect('lin', 'direct' + 'long'.repeat(62), now)
  limited.body.from = { userid: 'lin' }
  limited.body.text = { content: '私聊补充 <strong>金额</strong> 只显示给财务人员。' }
  delete limited.body.create_time
  for (const raw of [
    wecomFrame({}, now),
    wecomFrame({ text: { content: '重复投递不能覆盖原件' } }, now),
    wecomFrame({ msgid: 'unauthorized', chatid: 'wr_stock' }, now),
    wecomFrame(
      {
        msgid: 'refund-date',
        from: { userid: 'luo', corpid: wecom.corpId },
        text: { content: '同时显示退款申请时间和实际完成时间。' },
      },
      now,
    ),
    limited,
  ]) {
    const { entry } = wecomMessage(project, raw, now - 1000, now)
    if (entry) receiveChat(store, project, entry)
  }
}
