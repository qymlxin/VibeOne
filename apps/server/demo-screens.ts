import type { ScreenSpec } from '../../packages/contracts/screens.ts'

export const orderScreens: ScreenSpec[] = [
  {
    kind: 'list',
    title: '选择导出范围',
    caption: '请选择本次导出的订单。文件按当前账号权限生成。',
    fields: [
      { label: '当前筛选结果', value: '3,280 笔' },
      { label: '已选订单', value: '42 笔' },
    ],
    action: '下一步',
    empty: '当前筛选范围没有订单。',
    error: '订单列表加载失败，请重试。',
  },
  {
    kind: 'form',
    title: '确认导出信息',
    caption: '导出文件默认隐藏客户手机号。',
    fields: [
      { label: '文件名', value: '华南区订单' },
      { label: '接收人', value: '运营组' },
    ],
    action: '生成导出任务',
    empty: '没有可导出的记录。',
    error: '导出服务暂不可用。',
  },
  {
    kind: 'summary',
    title: '已开始后台导出',
    caption: '可在导出记录中查看文件。',
    fields: [
      { label: '预计耗时', value: '1 分钟' },
      { label: '文件格式', value: 'CSV' },
      { label: '保存时间', value: '24 小时' },
    ],
    action: '完成',
    empty: '暂无导出记录。',
    error: '未找到导出任务。',
  },
]

export const stockScreens: ScreenSpec[] = [
  {
    kind: 'form',
    title: '设置补货提醒',
    caption: '库存低于安全线时提醒采购，同一商品两小时内只提醒一次。',
    fields: [
      { label: '仓库', value: '上海 · 一仓' },
      { label: '商品', value: '轻便随行杯 450ml' },
      { label: '安全库存', value: '30 件' },
      { label: '接收小组', value: '采购一组' },
    ],
    action: '查看提醒效果',
    empty: '尚未选择商品。',
    error: '无法读取库存，请稍后重试。',
  },
  {
    kind: 'summary',
    title: '库存低于安全线',
    caption: '上海 · 一仓的轻便随行杯需要补货。',
    fields: [
      { label: '当前库存', value: '18 件' },
      { label: '安全线', value: '30 件' },
      { label: '缺口', value: '12 件' },
    ],
    action: '确认提醒',
    empty: '暂无需要补货的商品。',
    error: '提醒发送失败，请重试。',
  },
]

export function checkoutDesign(revised: boolean) {
  const screen: ScreenSpec = {
    kind: 'form',
    title: '确认收货地址',
    caption: revised
      ? '修改地址会重新核对配送范围，保留已选优惠和支付方式。'
      : '提交订单前请检查收货地址。',
    fields: [
      { label: '收货地址', value: '春和路 18 号' },
      { label: '门牌号', value: '2 号楼 302 室' },
      ...(revised ? [{ label: '已选优惠', value: '满 100 减 10' }] : []),
    ],
    action: '确认地址',
    empty: '请先添加收货地址。',
    error: revised
      ? '当前地址超出配送范围，请更换地址。原优惠和支付方式已保留。'
      : '请检查收货地址。',
  }
  return {
    solution: revised
      ? '在结算页校验门牌号与配送范围。修改地址后保留结算草稿，只刷新配送选项，继续使用原有优惠和支付方式。'
      : '在结算页校验门牌号与配送范围。修改地址后重新生成结算单。',
    validation: revised
      ? '验证漏填门牌号、跨区和弱网重试。复核改址前后优惠和支付方式，确认重复请求只更新一次。'
      : '验证门牌号缺失和超出配送范围时能看到提示。',
    risks: '地址服务不可用时暂停提交，保留结算草稿并提示稍后重试。',
    screens: [screen],
  }
}
