export const wecom = {
  botId: 'aibot_test',
  corpId: 'ww_example',
  secret: 'WECOM_TEST',
  groups: [
    { chatId: 'wr_orders', userId: 'chen' },
    { chatId: 'wr_orders', userId: 'luo' },
    { chatId: 'wr_stock', userId: 'lin' },
  ],
  directUsers: ['lin', 'mei'],
}

export const moment = Date.parse('2026-12-18T08:32:00Z')

export function wecomFrame(patch: Record<string, unknown> = {}, now = moment) {
  const body: Record<string, unknown> = {
    msgid: 'CAIQ16HMjQYY/NGagIOAgAMgq4KM0AI=',
    aibotid: wecom.botId,
    chattype: 'group',
    chatid: 'wr_orders',
    from: { userid: 'chen', corpid: wecom.corpId },
    create_time: Math.floor(now / 1000),
    msgtype: 'text',
    text: { content: '门店需要在退款报表中按品类筛选订单。' },
    quote: { msgtype: 'text', text: { content: 'ignored quote' } },
    response_url: 'https://example.invalid/temporary',
    ...patch,
  }
  return { cmd: 'aibot_msg_callback', headers: { req_id: 'private_header' }, body }
}
export function wecomDirect(user = 'lin', id = 'direct', now = moment) {
  const raw = wecomFrame(
    {
      msgid: id,
      chattype: 'single',
      from: { userid: user, corpid: wecom.corpId },
    },
    now,
  )
  delete raw.body.chatid
  return raw
}
