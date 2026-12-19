import { useRef, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { ReplyView, RepliesButton, ReplyEvidence } from './replies-view.tsx'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import { OriginField } from '../../apps/web/src/follow-view.tsx'
import { templateFor } from '../../packages/contracts/catalog.ts'
import { draft } from '../../packages/contracts/connections.ts'

const receiveReplies = {
  id: 'receiveReplies',
  title: '接收业务回复',
  type: 'check',
  initial: 'no',
  hint: '仅限启用后新收的原消息。回复由产品人员核对，不会自动回告。',
}
const when = ['receiveReplies', 'yes']
const githubReplies = [
  receiveReplies,
  {
    id: 'repositoryId',
    title: '仓库数字 ID',
    type: 'number',
    format: 'integer',
    when,
    hint: '必须与签名事件中的仓库编号一致。',
  },
  {
    id: 'replyAuthors',
    title: '允许回复的用户 ID',
    type: 'memo',
    format: 'ids',
    when,
    hint: '仅限人工账号，填写 GitHub 数字 ID，每行一个，最多 100 人。',
  },
  {
    id: 'replyService',
    title: '回告服务账号 ID',
    type: 'number',
    format: 'integer',
    optional: true,
    when,
    hint: '同时启用回告时必填。该账号不得加入允许回复的用户。',
  },
]
const feishuReplies = [
  receiveReplies,
  {
    id: 'replyConversations',
    title: '接收回复的会话',
    type: 'memo',
    format: 'labels',
    when,
    hint: '仅填收件白名单中的会话，每行一个。只接收原发送人的文本回复。',
  },
]
const templates = ['github', 'feishu'].map((kind) => {
  const template = templateFor(kind)
  return {
    ...template,
    fields: [...template.fields, ...(kind === 'github' ? githubReplies : feishuReplies)],
  }
})
const github = {
  id: 'row1',
  version: 1,
  provider: 'github',
  source: 'shop/orders #418',
  author: 'chen-biz',
  postedAt: '2026-12-18T08:18:14Z',
  original: '商家要按门店统计退款明细，导出文件用于月底对账。',
  text: '财务按退款完成时间对账。跨月发起、次月完成的退款，算在实际退款完成的月份。\n门店编码需要保留开头的 0。',
  mode: 'answer',
  item: { id: 'SHOP-132', version: 8, title: '导出退款对账明细', stage: 'definition' },
  url: 'https://github.com/shop/orders/issues/418#issuecomment-1101',
  questions: [
    { id: 'Q-1', question: '跨月退款按哪个月份计入？' },
    { id: 'Q-2', question: '门店编码能否按数字处理？' },
  ],
}
const feishu = {
  ...github,
  id: 'row2',
  provider: 'feishu',
  source: '原消息回复',
  author: '原消息发送人',
  url: undefined,
  text: '原来只导出了已付款记录。能再增加部分退款的订单吗？',
  original: '订单明细需要支持按支付状态筛选。',
  postedAt: '2026-12-18T06:03:00Z',
  item: { id: 'SHOP-127', version: 21, title: '订单明细导出支持筛选', stage: 'done' },
  mode: 'follow',
  questions: [],
}
const base = [
  github,
  feishu,
  {
    ...github,
    id: 'row3',
    item: undefined,
    source: 'shop/orders #390',
    text: '测试环境需要单独的短信验证码开关。',
    mode: 'unlinked',
  },
  {
    ...feishu,
    id: 'row4',
    text: '还是想补上跨境物流单号。',
    item: { ...feishu.item, id: 'SHOP-100' },
    mode: 'withdrawn',
  },
]
const delay = () => new Promise((resolve) => setTimeout(resolve, 150))
export function RepliesStudy({ Modal }) {
  const [visible, open] = useState('')
  const [mode, change] = useState('normal')
  const [dark, set] = useState(false)
  const [items, save] = useState(base)
  const [origin, follow] = useState()
  const entry = useRef(null)
  const launch = (which) => {
    entry.current = document.activeElement
    open(which)
  }
  const close = () => {
    open('')
    requestAnimationFrame(() => entry.current?.focus())
  }
  const authorized = mode !== 'viewer'
  const data =
    mode === 'empty'
      ? []
      : mode === 'pages'
        ? Array.from({ length: 13 }, (_, i) => ({
            ...github,
            id: 'page' + i,
            source: 'shop/orders #' + (418 + i),
          }))
        : mode === 'long'
          ? [
              {
                ...github,
                source: 'shop/' + 'repository-'.repeat(8) + ' #418',
                text: '<script>test</script>' + 'a'.repeat(900),
              },
            ]
          : items
  const count = data.filter((r) => !r.decision).length
  const scope = visible === 'work' ? 'SHOP-132' : undefined
  return (
    <main style={{ width: 'min(960px,94vw)', margin: '30px auto' }}>
      <section className="ti-tools">
        <button
          className="outline"
          onClick={() => {
            set(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}切换主题
        </button>
        <select aria-label="模拟状态" onChange={(e) => change(e.target.value)} value={mode}>
          {Object.entries({
            normal: '正常',
            empty: '空状态',
            broken: '加载错误',
            retry: '提交失败',
            viewer: '无权限',
            pages: '分页',
            long: '长文本',
          }).map(([id, l]) => (
            <option value={id} key={id}>
              {l}
            </option>
          ))}
        </select>
      </section>
      <div className="ti-top ti-tools">
        <h3>收件箱</h3>
        <div className="ti-tools">
          {authorized && <RepliesButton count={count} open={() => launch('inbox')} />}
          <button className="outline" disabled>
            导入工单
          </button>
          <button className="primary" disabled>
            录入消息
          </button>
        </div>
      </div>
      <div className="ti-top ti-tools">
        <h4>需求来源</h4>
        {authorized && (
          <button type="button" className="link" onClick={() => launch('work')}>
            业务回复
          </button>
        )}
      </div>
      {authorized && (
        <ConnectionView
          Modal={Modal}
          templates={templates}
          installed={[]}
          prepare={draft}
          project="SHOP"
          commands="在主机核对并应用"
          review={async () => ({ issues: [], credentials: [] })}
          save={() => {}}
          restore={() => []}
        />
      )}
      {(visible === 'inbox' || visible === 'work') && (
        <ReplyView
          Modal={Modal}
          close={close}
          scope={scope}
          load={async (reviewed, offset) => {
            await delay()
            if (mode === 'broken') {
              change('normal')
              throw Error()
            }
            const list = data.filter(
              (r) => !!r.decision === reviewed && (!scope || r.item?.id === scope),
            )
            return { items: list.slice(offset, offset + 10), more: offset + 10 < list.length }
          }}
          act={async (action) => {
            await delay()
            if (mode === 'retry') {
              change('normal')
              throw Error('记录有变化，请重新核对。')
            }
            const dismiss = action.type === 'intake.dismissReply'
            save((list) =>
              list.map((r) =>
                r.id === (action.reply?.id ?? action.id)
                  ? {
                      ...r,
                      decision: {
                        outcome: dismiss ? 'dismissed' : action.outcome,
                        note: dismiss ? action.reason : action.note,
                        at: new Date().toISOString(),
                        by: '陈舟',
                        questionId: action.questionId,
                      },
                    }
                  : r,
              ),
            )
          }}
          follow={(item, row) => {
            follow({ item, row })
            open('follow')
          }}
          visit={() => close()}
        />
      )}
      {visible === 'follow' && (
        <Modal title="新建跟进需求" close={close}>
          <ReplyEvidence row={origin.row} />
          <OriginField item={origin.item} />
          <label>
            需求标题
            <input placeholder="用一句话描述期望的变化" />
          </label>
          <button className="outline" onClick={close}>
            取消
          </button>
        </Modal>
      )}
    </main>
  )
}
