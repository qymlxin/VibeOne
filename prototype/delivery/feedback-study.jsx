import { useState, useRef } from 'react'
import { FeedbackView } from '../../apps/web/src/feedback-view.tsx'
export function FeedbackStudy({ Modal }) {
  const [show, open] = useState(false),
    [empty, hide] = useState(false),
    [broken, fail] = useState(false)
  const latest = useRef(null)
  const targets = ['飞书 · 业务调研群', 'GitLab · shop/orders #27']
  return (
    <main className="group-study">
      <h4>需求来源</h4>
      <button className="link" onClick={() => open(true)}>
        业务反馈
      </button>
      <button className="outline" onClick={() => fail(true)}>
        模拟加载失败
      </button>
      <button className="outline" onClick={() => hide(!empty)}>
        模拟无来源
      </button>
      <button className="outline" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
        切换主题
      </button>
      {show && (
        <FeedbackView
          Modal={Modal}
          close={() => open(false)}
          load={async () => {
            await new Promise((r) => setTimeout(r, 150))
            if (broken) {
              fail(false)
              throw Error()
            }
            const r = latest.current
            return {
              targets: empty
                ? []
                : targets.map((target, i) => ({
                    source: 's' + i,
                    target,
                    options: ['进度回告', '补充场景'].map((title, index) => {
                      const state = r?.target === target && r.title === title ? r.state : undefined
                      return {
                        topic: 't' + index,
                        title,
                        state,
                        canSend: !state || state === 'missing',
                        review: 'trial',
                        message:
                          '【VibeOne · SHOP-23】' +
                          (index
                            ? '请在原会话补充使用场景和遇到的问题。'
                            : '您反馈的需求已进入方案设计阶段。'),
                      }
                    }),
                  })),
              history: r ? [r] : [],
            }
          }}
          act={async (input) => {
            await new Promise((r) => setTimeout(r, 120))
            if (input.action === 'reconcile')
              latest.current = {
                ...latest.current,
                state: input.resolution,
                reference: input.reference,
                reason: undefined,
              }
            else {
              const state = latest.current ? 'accepted' : 'unknown'
              latest.current = {
                id: '1',
                version: 1,
                at: '2026-10-22T10:20:00Z',
                target: targets[Number(input.source[1])],
                title: input.topic === 't0' ? '进度回告' : '补充场景',
                state,
                actor: '林知夏',
                attempts: state === 'unknown' ? 1 : 2,
                reason: state === 'unknown' ? '请求中断，请先在原渠道核对。' : undefined,
                reference: state === 'accepted' ? 'reply-7295' : undefined,
              }
            }
            return latest.current
          }}
        />
      )}
    </main>
  )
}
