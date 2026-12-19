import { useRef, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import {
  ReplyView,
  RepliesButton,
  ReplyEvidence,
  ReplyReference,
} from '../../apps/web/src/replies-view.tsx'
import { gitlabReplyFields } from './gitlab-reply-fields.ts'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import { OriginField } from '../../apps/web/src/follow-view.tsx'
import { templateFor } from '../../packages/contracts/catalog.ts'
import { draft, items } from '../../packages/contracts/connections.ts'

const gl = templateFor('gitlab')
const gltemplate = { ...gl, fields: [...gl.fields, ...gitlabReplyFields] }
function prepare(template, raw, installed) {
  const next = draft(template, raw, installed)
  const { values } = next
  if (next.kind === 'gitlab' && values.receiveReplies === 'yes') {
    const accounts = [values.replyReader, ...items(values.replyAuthors)]
    if (values.replyService) accounts.push(values.replyService)
    if (
      !accounts.every((x) => /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x))) ||
      new Set(accounts).size !== accounts.length
    )
      throw Error('请核对数字 ID，读取、回复和回告须使用不同账号。')
    if (values.feedback === 'yes' && !values.replyService)
      throw Error('同时启用回告时，请填写回告服务账号 ID。')
    if (values.replyAudience !== 'yes') throw Error('请先确认项目全体成员均有权阅读来源评论。')
  }
  return next
}

const templates = ['github', 'feishu'].map(templateFor)
const github = {
  id: 'b182209fc377',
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
export function RepliesStudy({ Modal, gitlab = false }) {
  const [visible, open] = useState('')
  const [mode, change] = useState('normal')
  const [toast, notify] = useState('')
  const [dark, set] = useState(false)
  const first = gitlab
    ? {
        ...github,
        provider: 'gitlab',
        source: 'orders #418',
        url: 'https://code.example/shop/orders/-/issues/418#note_1101',
      }
    : github
  const [items, save] = useState(gitlab ? [first] : base)
  const [origin, follow] = useState()
  const entry = useRef(null)
  const launch = (which) => {
    notify('')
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
                ...first,
                source: 'shop/' + 'repository-'.repeat(8) + ' #418',
                text: '<script>test</script>' + 'a'.repeat(900),
              },
            ]
          : items
  const count = data.filter((r) => !r.decision).length
  const scope = visible === 'work' ? 'SHOP-132' : undefined
  return (
    <main style={{ width: 'min(960px,94vw)', margin: '30px auto' }}>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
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
        <select
          aria-label="模拟状态"
          onChange={(e) => {
            const next = e.target.value
            change(next)
            notify(next === 'toast' ? '需求已创建' : '')
          }}
          value={mode}
        >
          {Object.entries({
            normal: '正常',
            toast: '上一步已保存',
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
      <section className="ti-top" style={{ maxWidth: 390 }}>
        <div className="ti-top ti-tools">
          <h4>需求来源</h4>
          <button className="link" disabled>
            业务反馈
          </button>
        </div>
        <p>
          {gitlab ? 'GitLab' : 'GitHub'} · {first.source}
        </p>
        {authorized && (
          <button type="button" className="link" onClick={() => launch('work')}>
            业务回复
          </button>
        )}
      </section>
      {items[0].decision && (
        <section className="question-review" style={{ maxWidth: 420 }}>
          <strong>{github.questions[0].question}</strong>
          <div className="clarification-log">
            <small>
              已答复 · 陈舟 · 12 月 18 日 16:23 · <ReplyReference id={github.id} />
            </small>
            <p>{items[0].decision.note}</p>
          </div>
        </section>
      )}
      {authorized && (
        <ConnectionView
          Modal={Modal}
          templates={gitlab ? [gltemplate] : templates}
          installed={[]}
          prepare={prepare}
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
